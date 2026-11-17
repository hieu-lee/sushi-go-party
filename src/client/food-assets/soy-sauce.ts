/**
 * Soy sauce card: a clear flask-shaped glass bottle, wide and round at the bottom and narrowing to the neck, about half
 * full of dark soy sauce, with a red cap and a small square pour tab on the cap's left. The face is on the sauce,
 * seen through the glass: wide-set light blue eyes under small slanted brows, pink cheeks and a wide open mouth
 * (cream teeth, a red band and an orange tongue). The sauce is deep red under its surface and nearly black below,
 * with an amber reflection down its right side. The catalog has no soy sauce variants, so every variant builds
 * the same bottle.
 */
import * as THREE from 'three';
import { Builder, FoodDetail, Recipe, cached, canvasTexture, noShadow } from '../food-core';

type Point2 = readonly [radius: number, height: number];

/** Widest radius of the glass; the card's proportions below are in units of it. */
const R = 0.245;

/**
 * Outer glass silhouette traced from the card, as [radius, height] in units of R, from the edge of the flat base to
 * the neck inside the cap. The bottom is round, the widest point is low, and the sides narrow evenly to a short neck.
 */
const OUTER: readonly Point2[] = [
  [0.5, 0], [0.72, 0.03], [0.88, 0.1], [0.965, 0.21], [0.995, 0.36], [0.975, 0.54], [0.94, 0.73], [0.89, 0.92],
  [0.83, 1.1], [0.77, 1.3], [0.715, 1.5], [0.665, 1.7], [0.62, 1.88], [0.585, 2.05], [0.56, 2.22], [0.54, 2.38],
  [0.525, 2.52],
];

/** Glass wall and base thickness, and the gap between the inner wall and the sauce. */
const WALL = 0.0055;
const BASE = 0.009;
const SAUCE_GAP = 0.0012;
const SAUCE_BOTTOM = BASE + SAUCE_GAP;

/** Sauce level, and how far the meniscus climbs the wall. */
const LEVEL = 1.55 * R;
const MENISCUS = 0.004;

/** Cap: bottom and top heights and radii. The card's cap is slightly wider at the top. */
const CAP_Y0 = 2.43 * R;
const CAP_Y1 = 3.05 * R;
const CAP_R0 = 0.56 * R;
const CAP_R1 = 0.585 * R;
const CAP_EDGE = 0.009;

/** Pour tab on the cap's left: protrusion beyond the cap, height and depth; its inner end hides TAB_INSET inside the cap. */
const TAB_OUT = 0.22 * R;
const TAB_H = 0.24 * R;
const TAB_D = 0.21 * R;
const TAB_INSET = 0.02;
const TAB_BEVEL = 0.006;

/** Sauce texture layout: the side fills v 0 to SIDE_V (base to level), the surface fills v SURFACE_V to 1 (rim to centre). */
const TEX_W = 1024;
const TEX_H = 512;
const SIDE_V = 0.84;
const SURFACE_V = 0.87;

interface DetailSpec {
  /** Segments around the bottle, and samples along the glass silhouette. */
  readonly segments: number;
  readonly samples: number;
  readonly capSegments: number;
}

const DETAIL: Readonly<Record<FoodDetail, DetailSpec>> = {
  high: { segments: 64, samples: 32, capSegments: 48 },
  low: { segments: 24, samples: 14, capSegments: 20 },
};

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const v2 = ([r, h]: Point2): THREE.Vector2 => new THREE.Vector2(r * R, h * R);

/** Outer silhouette sampled evenly along its length, starting at the base centre. */
function outerProfile(samples: number): THREE.Vector2[] {
  const curve = new THREE.SplineCurve(OUTER.map(v2));
  return [new THREE.Vector2(0, 0), new THREE.Vector2(OUTER[0][0] * R * 0.5, 0), ...curve.getSpacedPoints(samples)];
}

/** Offset a silhouette inward along its normals; the base gets `base`, the walls `wall`, blended over the bottom curve. */
function inset(profile: readonly THREE.Vector2[], wall: number, base: number): THREE.Vector2[] {
  return profile.map((p, i) => {
    const a = profile[Math.max(0, i - 1)] ?? p;
    const b = profile[Math.min(profile.length - 1, i + 1)] ?? p;
    const tangent = new THREE.Vector2().subVectors(b, a).normalize();
    const outward = new THREE.Vector2(tangent.y, -tangent.x);
    const depth = base + (wall - base) * smoothstep(0.02 * R, 0.25 * R, p.y);
    return new THREE.Vector2(Math.max(0, p.x - outward.x * depth), p.y - outward.y * depth);
  });
}

/** Radius of a profile (bottom to top, radius rising then falling) at a height on its wall. */
function radiusAt(profile: readonly THREE.Vector2[], y: number): number {
  for (let i = profile.length - 1; i > 0; i--) {
    const a = profile[i - 1], b = profile[i];
    if (!a || !b || a.y > y || b.y < y || a.x === 0) continue;
    return b.y === a.y ? b.x : a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
  }
  return 0;
}

/**
 * Lathe with u = 0.5 facing +z, so the front of the texture is the front of the bottle. LatheGeometry leaves the
 * last profile point's normal unnormalised (its length is the last segment's), so normalise them all here.
 */
function latheFront(profile: readonly THREE.Vector2[], segments: number): THREE.LatheGeometry {
  const geometry = new THREE.LatheGeometry([...profile], segments, -Math.PI, Math.PI * 2);
  const normals = geometry.getAttribute('normal');
  const n = new THREE.Vector3();
  for (let i = 0; i < normals.count; i++) {
    n.fromBufferAttribute(normals, i).normalize();
    normals.setXYZ(i, n.x, n.y, n.z);
  }
  return geometry;
}

/** Sauce body as [radius, height] points with a texture v for each, from the bottom centre to the surface centre. */
function sauceProfile(inner: readonly THREE.Vector2[]): { points: THREE.Vector2[]; v: number[] } {
  const wall = inset(inner, SAUCE_GAP, SAUCE_GAP);
  const points: THREE.Vector2[] = [];
  const v: number[] = [];
  const sideV = (y: number): number => SIDE_V * clamp01((y - SAUCE_BOTTOM) / (LEVEL - SAUCE_BOTTOM));
  for (const p of wall) {
    if (p.y >= LEVEL) break;
    points.push(p);
    v.push(sideV(p.y));
  }
  const rim = radiusAt(wall, LEVEL);
  points.push(new THREE.Vector2(radiusAt(wall, LEVEL + MENISCUS), LEVEL + MENISCUS));
  v.push(SIDE_V);
  for (const k of [0.965, 0.9, 0.6, 0.25, 0]) {
    points.push(new THREE.Vector2(rim * k, k > 0.9 ? LEVEL + MENISCUS * 0.15 : LEVEL));
    v.push(SURFACE_V + (1 - SURFACE_V) * (1 - k));
  }
  return { points, v };
}

/** Cap silhouette, bottom centre to top centre: a slight flare, rounded top edge and a shallow dish on top. */
function capProfile(): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, CAP_Y0), new THREE.Vector2(CAP_R0 - 0.004, CAP_Y0), new THREE.Vector2(CAP_R0, CAP_Y0 + 0.004)];
  for (let i = 1; i <= 6; i++) {
    const t = i / 6;
    pts.push(new THREE.Vector2(CAP_R0 + (CAP_R1 - CAP_R0) * t, CAP_Y0 + 0.004 + (CAP_Y1 - CAP_EDGE - CAP_Y0 - 0.004) * t));
  }
  for (let i = 1; i <= 5; i++) {
    const a = (i / 5) * (Math.PI / 2);
    pts.push(new THREE.Vector2(CAP_R1 - CAP_EDGE + CAP_EDGE * Math.cos(a), CAP_Y1 - CAP_EDGE + CAP_EDGE * Math.sin(a)));
  }
  pts.push(new THREE.Vector2(CAP_R1 * 0.82, CAP_Y1 - 0.003), new THREE.Vector2(CAP_R1 * 0.45, CAP_Y1 - 0.005), new THREE.Vector2(0, CAP_Y1 - 0.005));
  return pts;
}

const CAP_TOP = new THREE.Color('#8c0000');
const CAP_SIDE_HI = new THREE.Color('#cc4a40');
const CAP_SIDE_LO = new THREE.Color('#aa3430');

/** Paint the cap: deep red on top, salmon down the side, a little darker toward the bottom edge. */
function paintCap(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const side = (pos.getY(i) - CAP_Y0) / (CAP_Y1 - CAP_Y0);
    c.copy(CAP_SIDE_LO).lerp(CAP_SIDE_HI, smoothstep(0, 0.75, side)).lerp(CAP_TOP, smoothstep(0.45, 0.85, nor.getY(i)));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Glass tint: a dark amber that darkens what is behind it a little instead of hazing it, with a soft light streak down
 * the front right of the empty upper glass, as on the card.
 */
function paintGlass(geometry: THREE.BufferGeometry, outer: boolean): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const colors = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const angle = Math.atan2(pos.getX(i), pos.getZ(i));
    const empty = smoothstep(LEVEL - 0.02, LEVEL + 0.03, pos.getY(i));
    const streak = outer ? smoothstep(0.42, 0.56, angle) * (1 - smoothstep(0.7, 0.86, angle)) * empty : 0;
    colors.set([0.16 + 0.84 * streak, 0.09 + 0.84 * streak, 0.04 + 0.8 * streak, 0.06 + 0.03 * empty + 0.24 * streak], i * 4);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  return geometry;
}

/**
 * Clear glass: a low-opacity tint that turns more opaque toward the silhouette and wherever it reflects light, so the
 * edges and highlights read while the sauce and face stay visible. Casts no shadow; the sauce and cap do.
 */
const glassMaterial = (): THREE.MeshStandardMaterial =>
  noShadow(cached('soy-sauce-glass', () => {
    const material = new THREE.MeshStandardMaterial({
      color: '#ffffff', vertexColors: true, roughness: 0.06, metalness: 0, transparent: true, depthWrite: false, envMapIntensity: 1.1,
    });
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `
        float soyFacing = abs( dot( normalize( geometryNormal ), geometryViewDir ) );
        float soyRim = pow( 1.0 - soyFacing, 2.2 );
        float soySpec = smoothstep( 0.16, 0.7, dot( totalSpecular, vec3( 0.3333 ) ) );
        diffuseColor.a = clamp( diffuseColor.a + soyRim * 0.42 + soySpec * 0.8, 0.0, 0.9 );
        #include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => 'soy-sauce-glass';
    return material;
  }));

/** Side colour of the sauce by height in units of R: deep red under the surface, nearly black from the face down. */
const SAUCE_RAMP: readonly [number, string][] = [[0, '#000000'], [0.7, '#020000'], [0.95, '#0a0000'], [1.15, '#1c0000'], [1.36, '#340000'], [1.55, '#420000']];

/** Card face, in units of R: chord offsets from the front and heights above the base, as measured on the card. */
const FACE = {
  eye: { chord: 0.5, h: 1.0, rx: 0.085, ry: 0.082, color: '#2a6ff0' },
  brow: { chord: 0.46, h: 1.2, half: 0.06, drop: 0.026, width: 0.028, color: '#050000' },
  blush: { chord: 0.7, h: 0.9, rx: 0.062, ry: 0.036, color: '#f25c96' },
  mouth: { top: 1.0, bottom: 0.6, half: 0.31, arch: 0.055 },
} as const;

/** The sauce texture: colour ramp, amber reflection, surface with an orange meniscus ring, and the face. */
const sauceTexture = (): THREE.Texture =>
  canvasTexture('tex:soy-sauce-sauce', TEX_W, TEX_H, (ctx, w, h) => {
    // Lay the face out on the high-detail sauce surface, so the texture does not depend on which detail builds first.
    const wall = inset(inset(outerProfile(DETAIL.high.samples), WALL, BASE), SAUCE_GAP, SAUCE_GAP);
    const rimAt = (y: number): number => radiusAt(wall, y);
    const Y = (hR: number): number => (1 - SIDE_V * clamp01((hR * R - SAUCE_BOTTOM) / (LEVEL - SAUCE_BOTTOM))) * h;
    /** Texture x of a point `chord` (in R) right of the front centre at height hR, on the sauce surface. */
    const X = (chord: number, hR: number): number => {
      const r = rimAt(hR * R) / R;
      return (0.5 + Math.asin(Math.max(-1, Math.min(1, chord / r))) / (Math.PI * 2)) * w;
    };
    /** Horizontal texture pixels per unit of R at a height; vertical ones are constant. */
    const sx = (hR: number): number => w / (Math.PI * 2 * (rimAt(hR * R) / R));
    const sy = (SIDE_V * h * R) / (LEVEL - SAUCE_BOTTOM);

    const side = ctx.createLinearGradient(0, Y(0), 0, Y(LEVEL / R));
    for (const [hR, color] of SAUCE_RAMP) side.addColorStop(clamp01(hR / (LEVEL / R)), color);
    ctx.fillStyle = side;
    ctx.fillRect(0, Y(LEVEL / R), w, h - Y(LEVEL / R));

    // Amber reflection down the right side, strongest near the surface, and a dim red edge on the left.
    const streak = (from: number, to: number, color: string, alpha: number): void => {
      const x0 = (0.5 + from / (Math.PI * 2)) * w, x1 = (0.5 + to / (Math.PI * 2)) * w;
      const across = ctx.createLinearGradient(x0, 0, x1, 0);
      across.addColorStop(0, 'rgba(0,0,0,0)');
      across.addColorStop(0.45, color);
      across.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = across;
      // One whole pixel row at a time, so the rows never overlap and the fade down the side stays smooth.
      const y0 = Math.floor(Y(LEVEL / R));
      for (let y = y0; y < h; y++) {
        ctx.globalAlpha = alpha * (1 - 0.65 * ((y - y0) / (h - y0)));
        ctx.fillRect(x0, y, x1 - x0, 1);
      }
      ctx.globalAlpha = 1;
    };
    streak(0.34, 1.16, '#9a4504', 0.9);
    streak(-1.32, -1.02, '#4a0800', 0.7);

    // Surface: darker than the side, since it faces the lights; a little lighter toward the rim, then the meniscus ring.
    const top = ctx.createLinearGradient(0, 0, 0, (1 - SURFACE_V) * h);
    top.addColorStop(0, '#380000');
    top.addColorStop(0.7, '#3e0000');
    top.addColorStop(1, '#4a0300');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, w, (1 - SURFACE_V) * h);
    const ring = ctx.createLinearGradient(0, (1 - SURFACE_V) * h - 4, 0, (1 - SIDE_V) * h + 2);
    ring.addColorStop(0, '#4a0300');
    ring.addColorStop(0.35, '#c4600e');
    ring.addColorStop(0.75, '#a44608');
    ring.addColorStop(1, '#420000');
    ctx.fillStyle = ring;
    ctx.fillRect(0, (1 - SURFACE_V) * h - 4, w, (SURFACE_V - SIDE_V) * h + 6);

    const ellipse = (cx: number, cy: number, rx: number, ry: number): void => {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    for (const s of [-1, 1]) {
      const { eye, brow, blush } = FACE;
      ctx.fillStyle = blush.color;
      ellipse(X(s * blush.chord, blush.h), Y(blush.h), blush.rx * sx(blush.h) * 1.6, blush.ry * sy);
      ctx.fillStyle = eye.color;
      ellipse(X(s * eye.chord, eye.h), Y(eye.h), eye.rx * sx(eye.h) * 1.2, eye.ry * sy);
      // Brows: short strokes whose inner ends sit lower, as on the card.
      ctx.strokeStyle = brow.color;
      ctx.lineWidth = brow.width * sy;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(X(s * (brow.chord + brow.half), brow.h + brow.drop), Y(brow.h + brow.drop));
      ctx.lineTo(X(s * (brow.chord - brow.half), brow.h - brow.drop), Y(brow.h - brow.drop));
      ctx.stroke();
    }

    // Mouth: a wide bowl with an arched top edge; cream teeth, a red band, and an orange tongue that fills the bowl.
    const { mouth } = FACE;
    const mh = mouth.top - mouth.bottom;
    const cx = X(0, mouth.top), half = mouth.half * sx((mouth.top + mouth.bottom) / 2);
    const yTop = Y(mouth.top), yBottom = Y(mouth.bottom), arch = mouth.arch * sy;
    const outline = new Path2D();
    outline.moveTo(cx - half, yTop + arch);
    outline.quadraticCurveTo(cx, yTop - arch, cx + half, yTop + arch);
    outline.ellipse(cx, yTop + arch, half, yBottom - yTop - arch, 0, 0, Math.PI, false);
    outline.closePath();
    ctx.save();
    ctx.lineWidth = 0.02 * sy;
    ctx.strokeStyle = '#2a0300';
    ctx.stroke(outline);
    ctx.clip(outline);
    ctx.fillStyle = '#e8dccd';
    ctx.fillRect(cx - half, yTop - arch, half * 2, yBottom - yTop + arch);
    const band = (offset: number, color: string, lift: number): void => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(cx - half * 1.1, yTop + arch + offset * mh * sy + lift);
      ctx.quadraticCurveTo(cx, yTop - arch + offset * mh * sy - lift, cx + half * 1.1, yTop + arch + offset * mh * sy + lift);
      ctx.lineTo(cx + half * 1.1, yBottom + 4);
      ctx.lineTo(cx - half * 1.1, yBottom + 4);
      ctx.closePath();
      ctx.fill();
    };
    band(0.25, '#b00000', 0);
    band(0.45, '#e85200', arch * 0.8);
    ctx.restore();
  });

/**
 * The sauce behind the glass. A low specular level keeps its reds deep under the room's reflections (the glass in
 * front carries the gloss), and a little emission from the same texture keeps the face's flat card colours bright.
 */
const sauceMaterial = (): THREE.MeshPhysicalMaterial =>
  cached('soy-sauce-sauce', () => new THREE.MeshPhysicalMaterial({
    color: '#ffffff', map: sauceTexture(), roughness: 0.32, metalness: 0, specularIntensity: 0.4, envMapIntensity: 0.4,
    emissive: '#ffffff', emissiveMap: sauceTexture(), emissiveIntensity: 0.3,
  }));

/** Matte red plastic; a low specular level keeps the red saturated under the room's white reflections. */
const capMaterial = (): THREE.MeshPhysicalMaterial =>
  cached('soy-sauce-cap', () => new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.5, metalness: 0, specularIntensity: 0.45, envMapIntensity: 0.5 }));

const TAB_COLOR = new THREE.Color('#9c0000');

/**
 * Square pour tab with rounded outer corners on the cap's left side, its top just under the cap's rim. The outline
 * is drawn inside the bevel, so it spans x from the tab's outer end to TAB_INSET inside the cap wall.
 */
function tabGeometry(): THREE.BufferGeometry {
  const x0 = -CAP_R1 - TAB_OUT + TAB_BEVEL, x1 = -CAP_R1 + TAB_INSET - TAB_BEVEL;
  const y0 = CAP_Y1 - 0.004 - TAB_H + TAB_BEVEL, y1 = CAP_Y1 - 0.004 - TAB_BEVEL;
  const r = 0.012;
  const shape = new THREE.Shape();
  shape.moveTo(x0, y0 + r);
  shape.lineTo(x0, y1 - r);
  shape.quadraticCurveTo(x0, y1, x0 + r, y1);
  shape.lineTo(x1, y1);
  shape.lineTo(x1, y0);
  shape.lineTo(x0 + r, y0);
  shape.quadraticCurveTo(x0, y0, x0, y0 + r);
  const depth = TAB_D - TAB_BEVEL * 2;
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: TAB_BEVEL, bevelSize: TAB_BEVEL, bevelSegments: 3, curveSegments: 4 });
  geometry.translate(0, 0, -depth / 2);
  const colors = new Float32Array(geometry.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) colors.set([TAB_COLOR.r, TAB_COLOR.g, TAB_COLOR.b], i);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

export const soySauce: Recipe = (b: Builder) => {
  const spec = DETAIL[b.detail];
  const outer = outerProfile(spec.samples);
  const inner = inset(outer, WALL, BASE);
  const sauce = sauceProfile(inner);

  const sauceGeometry = latheFront(sauce.points, spec.segments);
  const uv = sauceGeometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, sauce.v[i % sauce.points.length] ?? 0);
  b.add(sauceGeometry, sauceMaterial());

  b.add(paintCap(latheFront(capProfile(), spec.capSegments)), capMaterial());
  b.add(tabGeometry(), capMaterial());

  // Inner wall first (faces turned inward, so only its far side draws), then the outer wall: one merged draw that
  // blends back to front from any side.
  b.add(paintGlass(latheFront([...inner].reverse(), spec.segments), false), glassMaterial());
  b.add(paintGlass(latheFront(outer, spec.segments), true), glassMaterial());
};
