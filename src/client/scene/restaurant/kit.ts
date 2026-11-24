/**
 * Glazed ceramic tableware geometries, material definitions, and the RestaurantKit resource cache.
 */
import * as THREE from 'three';
import {
  BELT_W, canvasTex, lathe, paintGeometry, PALETTE, recomputeLatheNormals, smoothstep,
  type PaperColor,
} from './geometry';
import {
  brushedDraw, cushionDraw, fishDraw, floorDraw, fudaDraw, iceDraw, kanbanDraw, labelDraw,
  lemonDraw, nekoDraw, norenDraw, plasterDraw, runnerDraw, shisoDraw, strawDraw,
  sudareDraw, tamagoDraw, tatakiDraw, tatamiDraw, towelDraw, washiDraw, woodGrain,
} from './textures';

// Glazed ceramics

export const GLAZE = {
  ivory: new THREE.Color('#f3ead6'),
  ivoryWarm: new THREE.Color('#efe0c4'),
  emerald: new THREE.Color('#1d5a4b'),
  emeraldPool: new THREE.Color('#123f35'),
  coral: new THREE.Color('#d9603f'),
  celadon: new THREE.Color('#b4cdbd'),
  ochre: new THREE.Color('#c39b70'),
};

const gauss = (t: number): number => Math.exp(-t * t);

/** Emerald glaze pooled along the foot of a ceramic piece, with irregular drips, over the current colour in `out`. */
export function dripGlaze(x: number, y: number, z: number, line: number, out: THREE.Color): void {
  const drip = line + 0.009 * Math.sin(x * 21 + z * 6) + 0.006 * Math.sin(x * 57 + z * 13 + 1.3) + 0.012 * Math.max(0, Math.sin(x * 9 - z * 4)) ** 6;
  const t = smoothstep(drip + 0.007, drip - 0.007, y);
  out.lerp(GLAZE.emerald, t);
  if (t > 0.5) out.lerp(GLAZE.emeraldPool, smoothstep(drip - 0.01, drip - 0.04, y) * 0.6);
}

interface PlatterSize {
  /** Flat serving plateau (x by z) that the dish grid occupies. */
  width: number;
  depth: number;
}

/** Low-frequency glaze mottling so large glazed planes read as ceramic rather than flat paint. */
function mottle(x: number, z: number, out: THREE.Color): void {
  const n = Math.sin(x * 3.1 + Math.sin(z * 2.3) * 1.7) * Math.sin(z * 4.3 - x * 1.3) * 0.5 + 0.5;
  out.lerp(GLAZE.ivoryWarm, n * 0.55);
}

/** Height of the flat well on each serving platter. */
export const PLATTER_WELL_Y = 0.07;

/** Footed stoneware with a flat well and a rolled, hand-glazed lip. */
function sushiPlatter({ width, depth }: PlatterSize): THREE.BufferGeometry {
  const halfX = width / 2, halfZ = depth / 2, well = PLATTER_WELL_Y;
  const positions: number[] = [], index: number[] = [];
  const cornerSteps = 6, edgeSteps = 9;
  const stride = 4 * (cornerSteps + edgeSteps);
  const ring = (pad: number, y: number, scale = 1): void => {
    // The long sides have a slimmer roll, so the rotated three-row platter stays on the counter.
    const hw = halfX + pad, hd = halfZ + (pad <= 0.04 ? pad : 0.04 + (pad - 0.04) * 0.3);
    const r = Math.min(0.118, hw * 0.4, hd * 0.4);
    const corners = [[hw - r, hd - r], [-hw + r, hd - r], [-hw + r, -hd + r], [hw - r, -hd + r]];
    const first = positions.length / 3;
    const vertex = (x: number, z: number): void => {
      const phase = Math.atan2(z / hd, x / hw);
      const cut = 1 + 0.0028 * Math.sin(phase * 3 + 0.7) + 0.0015 * Math.sin(phase * 7);
      const lip = Math.max(0, y - well) * 0.12 * Math.sin(phase * 5 + 0.8);
      positions.push(x * cut * scale, y + lip, z * cut * scale);
    };
    for (const [corner, [cx, cz]] of corners.entries()) {
      const a = corner * Math.PI / 2, b = a + Math.PI / 2;
      for (let i = 0; i <= cornerSteps; i++) {
        const angle = a + (b - a) * i / cornerSteps;
        vertex(cx + r * Math.cos(angle), cz + r * Math.sin(angle));
      }
      const [nx, nz] = corners[(corner + 1) % corners.length];
      for (let i = 1; i < edgeSteps; i++) {
        const t = i / edgeSteps;
        vertex(THREE.MathUtils.lerp(cx, nx, t) + r * Math.cos(b), THREE.MathUtils.lerp(cz, nz, t) + r * Math.sin(b));
      }
    }
    if (first === 0) return;
    const prev = first - stride;
    for (let i = 0; i < stride; i++) {
      const next = (i + 1) % stride;
      index.push(prev + i, first + i, prev + next, prev + next, first + i, first + next);
    }
  };

  const profile = [
    [-0.064, 0.008], [-0.058, 0], [-0.034, 0], [-0.024, 0.013],
    [0.015, 0.023], [0.056, 0.042], [0.084, 0.072], [0.081, 0.089], [0.065, 0.097],
    [0.052, 0.092], [0.044, 0.079], [0.04, well],
  ];
  for (const [pad, y] of profile) ring(pad, y);
  ring(0.04, well, 0.78);
  ring(0.04, well, 0.44);
  const bottom = positions.length / 3, top = bottom + 1, last = bottom - stride;
  positions.push(0, 0.008, 0, 0, well, 0);
  for (let i = 0; i < stride; i++) {
    const next = (i + 1) % stride;
    index.push(bottom, i, next, top, last + next, last + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  paintGeometry(g, (x, y, z, out) => {
    mottle(x, z, out.copy(GLAZE.ivory));
    const brush = Math.sin(z * 17 + 0.6) * 0.044 + Math.sin(z * 35 + x * 6) * 0.018;
    const end = smoothstep(0.74, 1.03, Math.abs(x) / halfX + brush + (x < 0 ? 0.052 : 0));
    const lip = smoothstep(0.073, 0.096, y);
    out.lerp(GLAZE.celadon, Math.max(end * 0.87, lip * 0.38));
    out.lerp(GLAZE.emerald, end ** 2 * (0.64 + lip * 0.22));
    out.lerp(GLAZE.ochre, (1 - smoothstep(0.012, 0.032, y)) * 0.83);
  });
  return g;
}

/** Glazed bridge rest with a shallow saddle under the sticks. */
function chopstickRest(): THREE.BufferGeometry {
  const profile = [
    [-0.237, 0.03, 0.039, 0.083], [-0.223, 0.052, 0.015, 0.119], [-0.192, 0.072, 0, 0.132],
    [-0.141, 0.079, 0, 0.124], [-0.092, 0.081, 0.011, 0.112], [-0.05, 0.083, 0.017, 0.104],
    [0, 0.085, 0.02, 0.102], [0.05, 0.083, 0.017, 0.104], [0.094, 0.08, 0.012, 0.113],
    [0.146, 0.076, 0, 0.122], [0.187, 0.069, 0, 0.129], [0.219, 0.049, 0.014, 0.114], [0.231, 0.029, 0.036, 0.082],
  ];
  const circle = 16, positions: number[] = [], index: number[] = [];
  for (const [row, [z, width, base, top]] of profile.entries()) {
    for (let i = 0; i < circle; i++) {
      const angle = i * Math.PI * 2 / circle;
      const f = Math.max(0, (Math.cos(angle) + 0.88) / 1.88);
      positions.push(width * Math.sin(angle), THREE.MathUtils.lerp(base, top, f ** 0.69), z);
      if (row === 0) continue;
      const prev = (row - 1) * circle, thisRing = row * circle, next = (i + 1) % circle;
      index.push(prev + i, thisRing + i, prev + next, prev + next, thisRing + i, thisRing + next);
    }
  }
  const bottom = positions.length / 3, last = bottom - circle;
  positions.push(0, 0.063, profile[0][0], 0, 0.06, profile[profile.length - 1][0]);
  for (let i = 0; i < circle; i++) {
    const next = (i + 1) % circle;
    index.push(bottom, i, next, bottom + 1, last + next, last + i);
  }
  const rest = new THREE.BufferGeometry();
  rest.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rest.setIndex(index);
  rest.computeVertexNormals();
  paintGeometry(rest, (x, y, z, out) => {
    const dip = Math.abs(z) + 0.013 * Math.sin(x * 90 + y * 24) + (z < 0 ? 0.014 : 0);
    out.copy(GLAZE.ivory).lerp(GLAZE.celadon, smoothstep(0.072, 0.16, dip));
    out.lerp(GLAZE.emerald, smoothstep(0.117, 0.226, dip) * 0.85);
    out.lerp(GLAZE.ochre, 1 - smoothstep(0.004, 0.025, y));
  });
  return rest;
}

/**
 * Lathe of a standing torso silhouette (profile smoothed through a Catmull-Rom spline) with an elliptical
 * cross-section and contrapposto hip shift.
 */
function torsoLathe(profile: readonly (readonly [number, number])[], depthScale: number, hipShift: number, hipY: number, segments = 40): THREE.BufferGeometry {
  const spline = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(r, y)));
  const g = new THREE.LatheGeometry(spline.getPoints(profile.length * 2), segments);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setX(i, p.getX(i) + hipShift * gauss((y - hipY) / (hipY * 0.6)));
    p.setZ(i, p.getZ(i) * depthScale);
  }
  recomputeLatheNormals(g);
  return g;
}


// Materials, textures and cached geometry

const MATERIALS = {
  plaster: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, plasterDraw), color: '#fff6e8', roughness: 0.95 }),
  cedar: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#6a4128', '#432716', '#835638', 61)), roughness: 0.62 }),
  walnut: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#4d301e', '#2e1b10', '#64412a', 67)), roughness: 0.5 }),
  hinoki: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, woodGrain('#e2c294', '#bd9160', '#f3dab3', 71)), roughness: 0.5 }),
  boards: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, woodGrain('#d8ba90', '#9b714d', '#f1d6ac', 107, 5)), roughness: 0.72 }),
  ceiling: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, woodGrain('#7d5435', '#54351f', '#93684a', 73, 5)), roughness: 0.8 }),
  floor: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, floorDraw), roughness: 0.76 }),
  lacquer: () => new THREE.MeshPhysicalMaterial({ color: '#235849', roughness: 0.32, clearcoat: 0.85, clearcoatRoughness: 0.15 }),
  lacquerBlack: () => new THREE.MeshPhysicalMaterial({ color: '#1d1512', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 }),
  lacquerRed: () => new THREE.MeshPhysicalMaterial({ color: '#9e2a1d', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 }),
  brass: () => new THREE.MeshStandardMaterial({ color: '#cba769', metalness: 0.9, roughness: 0.36 }),
  steel: () => new THREE.MeshStandardMaterial({ color: '#c6cbc7', metalness: 0.88, roughness: 0.67, roughnessMap: canvasTex(128, 64, brushedDraw, false) }),
  steelDark: () => new THREE.MeshStandardMaterial({ color: '#56595a', metalness: 0.7, roughness: 0.45 }),
  rubber: () => new THREE.MeshStandardMaterial({ color: '#2b2826', roughness: 0.8 }),
  slat: () => new THREE.MeshStandardMaterial({ color: '#d9d6cb', roughness: 0.46, metalness: 0.2 }),
  washi: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, washiDraw), color: '#f2e9d6', roughness: 0.94 }),
  shade: () => new THREE.MeshStandardMaterial({ color: '#24170f', roughness: 1 }),
  stone: () => new THREE.MeshStandardMaterial({ color: '#97958c', roughness: 0.9, vertexColors: true }),
  bamboo: () => new THREE.MeshStandardMaterial({ roughness: 0.52, vertexColors: true }),
  sudare: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 128, sudareDraw), transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.72 }),
  leaf: () => new THREE.MeshStandardMaterial({ roughness: 0.58, side: THREE.DoubleSide, vertexColors: true }),
  blossom: () => new THREE.MeshStandardMaterial({ roughness: 0.72, side: THREE.DoubleSide, vertexColors: true }),
  branch: () => new THREE.MeshStandardMaterial({ color: '#4a3020', roughness: 0.8 }),
  glass: () => new THREE.MeshPhysicalMaterial({ color: '#e8f4f2', roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false, envMapIntensity: 1.4, side: THREE.DoubleSide }),
  bottleGreen: () => new THREE.MeshPhysicalMaterial({ color: '#284a38', roughness: 0.14, clearcoat: 1 }),
  bottleAmber: () => new THREE.MeshPhysicalMaterial({ color: '#754625', roughness: 0.13, clearcoat: 1 }),
  label: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 128, labelDraw), roughness: 0.85 }),
  figure: () => new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.07 }),
  stoneware: () => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.39, clearcoat: 0.36, clearcoatRoughness: 0.23 }),
  ivory: () => new THREE.MeshPhysicalMaterial({ color: PALETTE.ivory, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.1 }),
  emerald: () => new THREE.MeshPhysicalMaterial({ color: '#1e6352', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 }),
  coral: () => new THREE.MeshPhysicalMaterial({ color: PALETTE.coral, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 }),
  celadon: () => new THREE.MeshPhysicalMaterial({ color: '#9fbfae', roughness: 0.2, clearcoat: 1 }),
  inkGlaze: () => new THREE.MeshPhysicalMaterial({ color: '#2a2a28', roughness: 0.25, clearcoat: 1 }),
  ochre: () => new THREE.MeshPhysicalMaterial({ color: '#c9a46b', roughness: 0.35, clearcoat: 0.8 }),
  iron: () => new THREE.MeshStandardMaterial({ color: '#26221f', roughness: 0.55, metalness: 0.6 }),
  ice: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 256, iceDraw), roughness: 0.15, clearcoat: 1 }),
  salmon: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 128, fishDraw('#f47a4c', '#ffe1cc', 9)), roughness: 0.35, clearcoat: 0.7 }),
  tuna: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 128, fishDraw('#b8203a', '#e45b6c', 5)), roughness: 0.38, clearcoat: 0.6 }),
  hamachi: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 128, fishDraw('#f2d2bf', '#e88f87', 6)), roughness: 0.35, clearcoat: 0.7 }),
  whitefish: () => new THREE.MeshPhysicalMaterial({ map: canvasTex(256, 128, fishDraw('#f7ebe3', '#f0b9b2', 11)), roughness: 0.3, clearcoat: 0.8 }),
  tamago: () => new THREE.MeshStandardMaterial({ map: canvasTex(1, 128, tamagoDraw), roughness: 0.55 }),
  ikura: () => new THREE.MeshPhysicalMaterial({ color: '#e65a23', roughness: 0.16, clearcoat: 1 }),
  gari: () => new THREE.MeshPhysicalMaterial({ color: '#f4b3a8', roughness: 0.3, clearcoat: 0.6, side: THREE.DoubleSide }),
  shiso: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, shisoDraw), roughness: 0.55, side: THREE.DoubleSide }),
  lemon: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, lemonDraw), roughness: 0.45 }),
  wasabiRoot: () => new THREE.MeshStandardMaterial({ color: '#7f9e4b', roughness: 0.7 }),
  rice: () => new THREE.MeshStandardMaterial({ color: '#faf6ec', roughness: 0.8 }),
  blade: () => new THREE.MeshStandardMaterial({ color: '#d9dcdc', metalness: 1, roughness: 0.18 }),
  rope: () => new THREE.MeshStandardMaterial({ color: '#c94a32', roughness: 0.8 }),
  straw: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, strawDraw), roughness: 0.9 }),
  towel: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 64, towelDraw), roughness: 0.95 }),
  cushion: () => new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, cushionDraw), roughness: 0.95 }),
  runner: () => new THREE.MeshStandardMaterial({ map: canvasTex(192, 512, runnerDraw), roughness: 0.95 }),
  tatami: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, tatamiDraw), roughness: 0.85 }),
  tataki: () => new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, tatakiDraw), roughness: 0.9 }),
  fuda: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, fudaDraw), roughness: 0.75 }),
  kanban: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, kanbanDraw), roughness: 0.55 }),
  norenFront: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, norenDraw), roughness: 0.9, side: THREE.DoubleSide }),
  neko: () => new THREE.MeshStandardMaterial({ map: canvasTex(512, 512, nekoDraw), roughness: 0.24 }),
} satisfies Record<string, () => THREE.Material>;

export type MaterialName = keyof typeof MATERIALS;


export function lanternPaper(kit: RestaurantKit, map: THREE.Texture, ivory: number, coral: number): Record<PaperColor, THREE.Material> {
  const make = (color: PaperColor, glow: number): THREE.Material => kit.own(new THREE.MeshStandardMaterial({
    map, color, emissive: color, emissiveMap: map, emissiveIntensity: glow, roughness: 0.8,
  }));
  return { [PALETTE.ivory]: make(PALETTE.ivory, ivory), [PALETTE.coral]: make(PALETTE.coral, coral) };
}

type CacheKey = 'seatPlatter' | 'chopstickRest' | 'knob' | 'torsoVase' | 'tokkuri' | 'slat';

/** Owns every set-dressing geometry, material and texture it hands out. */
export class RestaurantKit {
  private readonly materials = new Map<MaterialName, THREE.Material>();
  private readonly geometries = new Map<CacheKey, THREE.BufferGeometry>();
  private readonly platters = new Map<string, THREE.BufferGeometry>();
  private readonly extras = new Set<{ dispose(): void }>();

  readonly rain = {
    atlas: new THREE.Uniform<THREE.Texture | null>(null),
    tile: new THREE.Uniform(new THREE.Vector2(0, 5)),
    glassPhase: new THREE.Uniform(0),
  };
  readonly windowNight = this.rainyPane({ rainChannel: 0.35, rainOpacity: 0.20 });

  rainyPane({ rainChannel, rainOpacity = 0.63, pavingFraction = 0 }: {
    rainChannel: number;
    rainOpacity?: number;
    pavingFraction?: number;
  }) {
    const backdrop = new THREE.Uniform<THREE.Texture | null>(null);
    const material = this.own(new THREE.ShaderMaterial({
      uniforms: {
        ...this.rain,
        backdrop,
        rainChannel: new THREE.Uniform(rainChannel),
        rainOpacity: new THREE.Uniform(rainOpacity),
        pavingFraction: new THREE.Uniform(pavingFraction),
      },
      toneMapped: false,
      vertexShader: `
        varying vec2 viewUv;
        void main() {
          viewUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D backdrop, atlas;
        uniform vec2 tile;
        uniform float rainChannel, rainOpacity, glassPhase, pavingFraction;
        varying vec2 viewUv;
        void main() {
          vec3 outside = max(texture2D(backdrop, viewUv).rgb, vec3(0.002, 0.004, 0.008));
          const vec2 inset = 0.5 / vec2(512.0, 256.0);
          vec2 atlasUv = (tile + clamp(viewUv, inset, 1.0 - inset)) / vec2(8.0, 6.0);
          vec2 rain = texture2D(atlas, atlasUv).rg;
          float warmth = smoothstep(0.02, 0.3, outside.r - outside.b);
          vec3 glint = mix(vec3(0.23, 0.32, 0.40), vec3(0.60, 0.45, 0.28), warmth);
          vec3 view = mix(outside, glint, mix(rain.r, rain.g, rainChannel) * rainOpacity);

          // Stagger the short trails and let their brighter beads slip down the glass.
          float column = viewUv.x * 39.0 + viewUv.y * 0.16;
          float seed = fract((floor(column) + 0.5) * 0.618034);
          float x = fract(column) - mix(0.24, 0.76, seed);
          float y = fract(viewUv.y * 3.0 + glassPhase + seed * 7.0);
          float length = mix(0.13, 0.43, fract(seed * 9.2));
          float trail = smoothstep(0.02, 0.08, y) * (1.0 - smoothstep(0.08, length, y));
          float bead = 1.0 - smoothstep(0.02, 0.12, abs(y - 0.075) * 2.3 + abs(x));
          float streak = (1.0 - smoothstep(0.018, 0.085, abs(x))) * trail;
          float edge = 1.0 - smoothstep(0.0, 0.28, min(viewUv.x, 1.0 - viewUv.x));
          float reflection = edge * smoothstep(0.26, 0.93, viewUv.y)
            + 0.45 * smoothstep(0.83, 1.0, viewUv.y);
          // The street material also covers the paving outside the threshold.
          float glass = smoothstep(pavingFraction, pavingFraction + 0.14, viewUv.y);
          view += glass * (glint * (0.048 * streak + 0.063 * bead) * step(0.37, seed)
            + vec3(0.024, 0.010, 0.003) * reflection);
          gl_FragColor = vec4(view, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    return { material, backdrop };
  }

  mat(name: MaterialName): THREE.Material {
    let m = this.materials.get(name);
    if (!m) {
      m = MATERIALS[name]();
      this.materials.set(name, m);
    }
    return m;
  }

  /** Track an extra disposable (sprite materials, textures) owned by set dressing outside the scene graph walk. */
  own<T extends { dispose(): void }>(resource: T): T {
    this.extras.add(resource);
    return resource;
  }

  private cached(key: CacheKey, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.geometries.get(key);
    if (!g) {
      g = make();
      this.geometries.set(key, g);
    }
    return g;
  }

  /** Serving platter sized to the current dish grid. */
  ownPlatter(size: PlatterSize): THREE.BufferGeometry {
    const key = `${size.width.toFixed(3)}x${size.depth.toFixed(3)}`;
    let g = this.platters.get(key);
    if (!g) {
      g = sushiPlatter(size);
      this.platters.set(key, g);
    }
    return g;
  }

  seatPlatter(): THREE.BufferGeometry {
    return this.cached('seatPlatter', () => sushiPlatter({ width: 3.56, depth: 1.0 }));
  }

  chopstickRest(): THREE.BufferGeometry {
    return this.cached('chopstickRest', chopstickRest);
  }

  private restSupportHeight = 0;

  /** Height under the resting chopsticks at local z = ±0.05. */
  restSupport(): number {
    if (this.restSupportHeight === 0) {
      const p = this.chopstickRest().getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getX(i)) <= 0.07 && Math.abs(Math.abs(p.getZ(i)) - 0.05) <= 0.004) this.restSupportHeight = Math.max(this.restSupportHeight, p.getY(i));
      }
    }
    return this.restSupportHeight;
  }

  /** Turned coral-glazed pull for the tray dome. */
  knob(): THREE.BufferGeometry {
    return this.cached('knob', () => lathe([[0, 0], [0.101, 0], [0.12, 0.012], [0.118, 0.031], [0.09, 0.046],
      [0.061, 0.077], [0.058, 0.111], [0.083, 0.134], [0.111, 0.162], [0.113, 0.19], [0.102, 0.219],
      [0.08, 0.239], [0.043, 0.254], [0, 0.259]], 24));
  }

  /** Tall emerald torso vase with a flared lip (ikebana). Base at y = 0, height 0.92. */
  torsoVase(): THREE.BufferGeometry {
    return this.cached('torsoVase', () => {
      const g = torsoLathe([[0, 0], [0.125, 0], [0.145, 0.012], [0.15, 0.039], [0.178, 0.067], [0.214, 0.172], [0.233, 0.302], [0.222, 0.383], [0.193, 0.49], [0.163, 0.577], [0.184, 0.645], [0.218, 0.725], [0.209, 0.777], [0.166, 0.821], [0.087, 0.863], [0.068, 0.888], [0.088, 0.911], [0.088, 0.922], [0.075, 0.925], [0.059, 0.905], [0.047, 0.87], [0, 0.854]], 0.74, 0.025, 0.3, 28);
      paintGeometry(g, (x, y, z, out) => {
        const theta = Math.atan2(z, x);
        const run = 0.708 - 0.05 * Math.max(0, Math.sin(theta * 7)) ** 3 - 0.026 * Math.sin(theta * 11);
        out.copy(GLAZE.emerald).lerp(GLAZE.ivory, smoothstep(run - 0.015, run + 0.03, y));
        out.lerp(GLAZE.coral, smoothstep(0.889, 0.921, y) * 0.75);
        out.lerp(GLAZE.ochre, 1 - smoothstep(0.028, 0.059, y));
        out.multiplyScalar(0.94 + 0.06 * Math.sin(y * 107 + Math.sin(theta * 3) * 0.19) ** 6);
      });
      return g;
    });
  }

  /** Sake flask with a torso silhouette: ivory with an emerald pooled base. Height 0.34. */
  tokkuri(): THREE.BufferGeometry {
    return this.cached('tokkuri', () => {
      const g = torsoLathe([[0, 0], [0.07, 0], [0.085, 0.02], [0.1, 0.09], [0.08, 0.16], [0.095, 0.22], [0.07, 0.27], [0.03, 0.3], [0.026, 0.32], [0.034, 0.34], [0, 0.34]], 0.85, 0.006, 0.09, 20);
      paintGeometry(g, (x, y, z, out) => dripGlaze(x, y, z, 0.08, out.copy(GLAZE.ivory)));
      return g;
    });
  }

  /** Crescent conveyor plate: convex leading edge nests into the next plate's concave trailing edge. Top at y = 0. */
  slat(): THREE.BufferGeometry {
    return this.cached('slat', () => {
      const w = BELT_W - 0.05, sag = 0.08, half = 0.172;
      const shape = new THREE.Shape();
      const steps = 8;
      for (let i = 0; i <= steps; i++) {
        const z = -w / 2 + (i / steps) * w;
        const x = half + sag * (1 - (2 * z / w) ** 2);
        if (i === 0) shape.moveTo(x, z);
        else shape.lineTo(x, z);
      }
      for (let i = steps; i >= 0; i--) {
        const z = -w / 2 + (i / steps) * w;
        shape.lineTo(-half + sag * (1 - (2 * z / w) ** 2), z);
      }
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1, curveSegments: 4 });
      g.rotateX(Math.PI / 2);
      g.translate(-sag * 0.5, -0.008, 0);
      // Lift the leading edge a hair so overlapping plates on the curves layer like scales instead of z-fighting.
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + (p.getX(i) - half) * 0.02);
      g.computeVertexNormals();
      return g;
    });
  }

  dispose(): void {
    for (const g of this.geometries.values()) g.dispose();
    for (const g of this.platters.values()) g.dispose();
    for (const m of this.materials.values()) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
      m.dispose();
    }
    for (const r of this.extras) r.dispose();
    this.geometries.clear();
    this.platters.clear();
    this.materials.clear();
    this.extras.clear();
  }
}
