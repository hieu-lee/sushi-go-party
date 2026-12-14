/**
 * Cached 3D table-prop builders owned by SushiScene: placemats, dessert boards, domed lacquer trays,
 * kaiten small plates, opponent seat furniture, special-order flags, and dish picking proxies.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  DOME_CURVE, DOME_RISE, DOME_RX, DOME_RZ, DOME_Y, MAT_TOP, MAT_Y, SEAT_BOARD, SHELF_Y, SHELF_Z,
  STOOL_FLOOR, STOOL_Y, STOOL_Z, TRAY_D, TRAY_FLOOR, TRAY_L, TRAY_RIM_W, domePlan,
} from './constants';
import {
  addCaddy, addHotWaterTap, Batch, BELT_Y, canvasTex, COUNTER_Y, PALETTE, recomputeLatheNormals,
  RestaurantKit, rng, seigaiha, woodGrain,
} from './restaurant';
import type { Tray } from './types';

interface TrayGeometries {
  body: THREE.BufferGeometry;
  inner: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  dome: THREE.BufferGeometry;
  band: THREE.BufferGeometry;
  proxy: THREE.BufferGeometry;
}

export class TablePropKit {
  private matMaterial: THREE.MeshStandardMaterial | null = null;
  private domeMaterial: THREE.MeshPhysicalMaterial | null = null;
  private trayGeometries: TrayGeometries | null = null;
  private trayMaterials: { lacquer: THREE.Material; inner: THREE.Material } | null = null;
  private smallPlateGeo: THREE.BufferGeometry | null = null;
  private readonly smallPlateMats = new Map<string, THREE.Material>();
  private proxyGeo: THREE.BufferGeometry | null = null;
  private seatFurniture: THREE.Group | null = null;
  private flagMat: THREE.Material | null = null;
  private flagTemplate: THREE.Group | null = null;

  constructor(
    private readonly kit: RestaurantKit,
    private readonly hidden: THREE.Material,
  ) {}

  /** Woven rush placemat with a stitched fabric binding. */
  placemat(width: number, depth: number): THREE.Mesh<RoundedBoxGeometry, THREE.MeshStandardMaterial> {
    this.matMaterial ??= new THREE.MeshStandardMaterial({
      map: canvasTex(256, 512, (ctx, w, h) => {
        ctx.fillStyle = '#b8a279';
        ctx.fillRect(0, 0, w, h);
        const r = rng(91);
        for (let y = 0; y < h; y += 8) {
          const g = ctx.createLinearGradient(0, y, 0, y + 8);
          g.addColorStop(0, '#9e8c63');
          g.addColorStop(0.26, r() > 0.5 ? '#d9c593' : '#d1bd8c');
          g.addColorStop(0.66, '#c7b380');
          g.addColorStop(1, '#ae986b');
          ctx.fillStyle = g;
          ctx.fillRect(0, y, w, 8);
          for (let x = y % 16 ? -5 : 0; x < w; x += 10) {
            ctx.fillStyle = 'rgba(98,87,60,0.24)';
            ctx.fillRect(x, y + 4 + r() * 1.5, 4 + r() * 4, 1);
            ctx.fillStyle = 'rgba(244,232,185,0.31)';
            ctx.fillRect(x + 1, y + 3, 3 + r() * 3, 0.8);
          }
        }
        for (const x of [0, w * 0.165, w * 0.835 - 9, w - 9]) {
          ctx.fillStyle = '#315b4b';
          ctx.fillRect(x, 0, 9, h);
          ctx.fillStyle = '#557360';
          ctx.fillRect(x + 1.5, 0, 1, h);
          ctx.fillRect(x + 6.5, 0, 1, h);
          ctx.fillStyle = '#9d9b77';
          for (let y = 2; y < h; y += 7) ctx.fillRect(x + 4, y, 1, 3);
        }
      }),
      roughness: 0.89,
    });
    const mat = new THREE.Mesh(new RoundedBoxGeometry(width, 0.025, depth, 2, 0.01), this.matMaterial);
    mat.receiveShadow = true;
    return mat;
  }

  /**
   * Board for kept desserts: a low emerald-lacquer tray with a hinoki inset (own seat, with brass corner fittings) or a
   * slim hinoki tray at the belt edge (opponents). Its top is at `height`; kept desserts are its children.
   */
  dessertBoard(size: { width: number; depth: number; height: number }, own: boolean): THREE.Group {
    const g = new THREE.Group();
    const b = new Batch(false);
    const K = this.kit;
    const { width: w, depth: d, height: h } = size;
    const m = (x: number, y: number, z: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, y, z);
    b.add(new RoundedBoxGeometry(w, h, d, 2, Math.min(0.015, h / 2)), K.mat(own ? 'lacquer' : 'walnut'), m(0, h / 2, 0), { uv: { scale: 1, grain: 0 }, cast: true });
    b.add(new THREE.BoxGeometry(w - 0.06, 0.004, d - 0.06), K.mat('hinoki'), m(0, h + 0.0005 - 0.002, 0), { uv: { scale: 1.2, grain: 0 }, cast: false });
    if (own) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          b.add(new THREE.BoxGeometry(0.07, 0.006, 0.07), K.mat('brass'), m(sx * (w / 2 - 0.035), h + 0.001, sz * (d / 2 - 0.035)), { cast: false });
        }
      }
    }
    const shell = new THREE.Group();
    shell.name = 'board-shell';
    shell.scale.setScalar(0.001);
    shell.visible = false;
    b.flush(shell);
    g.add(shell);
    return g;
  }

  private makeDomeMaterial(): THREE.MeshPhysicalMaterial {
    if (this.domeMaterial) return this.domeMaterial;
    // Lathe UV: v = 0 at the rim, v = 1 at the apex; canvas y runs the other way (flipY).
    const tex = canvasTex(1024, 256, (ctx, w, h) => {
      const slip = ctx.createLinearGradient(0, 0, 0, h);
      slip.addColorStop(0, '#e7d9bc');
      slip.addColorStop(0.31, '#f8efdf');
      slip.addColorStop(0.63, '#f1e5cd');
      slip.addColorStop(1, '#f5ead2');
      ctx.fillStyle = slip;
      ctx.fillRect(0, 0, w, h);
      const r = rng(77);
      for (let i = 0; i < 2080; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(169,140,102,0.21)' : 'rgba(255,252,231,0.36)';
        ctx.fillRect(r() * w, r() * h, 0.6 + r(), 0.6 + r());
      }
      seigaiha(ctx, 0, h * 0.785, w, h * 0.17, 16, '#466e5b', '#ebdfc7');
      ctx.fillStyle = '#2d5949';
      ctx.fillRect(0, h * 0.95, w, h * 0.05);
      ctx.fillRect(0, h * 0.78, w, h * 0.013);
      ctx.fillStyle = '#ad7955';
      ctx.fillRect(0, h * 0.757, w, h * 0.009);
      ctx.fillStyle = '#ae6650';
      ctx.fillRect(0, 0, w, h * 0.035);
    });
    tex.wrapT = THREE.ClampToEdgeWrapping;
    this.domeMaterial = this.kit.own(new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 }));
    this.kit.own(tex);
    return this.domeMaterial;
  }

  /** Builds one lacquered belt tray with its ceramic cloche dome and adds it to `scene`. */
  makeTray(scene: THREE.Scene): Tray {
    const baseDepth = 0.06;
    if (!this.trayGeometries) {
      const frame = new THREE.Shape();
      const w = TRAY_L / 2;
      const d = TRAY_D / 2;
      const r = 0.14;
      const rounded = (s: THREE.Shape | THREE.Path, hw: number, hd: number, rr: number): void => {
        s.moveTo(-hw + rr, -hd);
        s.lineTo(hw - rr, -hd);
        s.quadraticCurveTo(hw, -hd, hw, -hd + rr);
        s.lineTo(hw, hd - rr);
        s.quadraticCurveTo(hw, hd, hw - rr, hd);
        s.lineTo(-hw + rr, hd);
        s.quadraticCurveTo(-hw, hd, -hw, hd - rr);
        s.lineTo(-hw, -hd + rr);
        s.quadraticCurveTo(-hw, -hd, -hw + rr, -hd);
      };
      rounded(frame, w, d, r);
      const hole = new THREE.Path();
      rounded(hole, w - TRAY_RIM_W, d - TRAY_RIM_W, r * 0.6);
      frame.holes.push(hole);
      const rimDepth = 0.12;
      const rimBevel = 0.015;
      const rim = new THREE.ExtrudeGeometry(frame, { depth: rimDepth, bevelEnabled: true, bevelSize: rimBevel, bevelThickness: rimBevel, bevelSegments: 2 }).rotateX(-Math.PI / 2).translate(0, baseDepth, 0);
      const baseShape = new THREE.Shape();
      rounded(baseShape, w, d, r);
      const base = new THREE.ExtrudeGeometry(baseShape, { depth: baseDepth, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 }).rotateX(-Math.PI / 2);
      const body = mergeGeometries([base, rim]);
      base.dispose();
      rim.dispose();
      if (!body) throw new Error('tray body merge failed');
      const inner = new THREE.PlaneGeometry(TRAY_L - 0.16, TRAY_D - 0.16).rotateX(-Math.PI / 2);
      // Brass corner fittings (kanagu) wrapping each rim corner, plus two small carrying grips on the short ends.
      const trimParts: THREE.BufferGeometry[] = [];
      const corner = new THREE.Shape();
      corner.absarc(0, 0, r - 0.008, 0, Math.PI / 2, false);
      corner.absarc(0, 0, r - 0.047, Math.PI / 2, 0, true);
      corner.closePath();
      const brassCorner = new THREE.ExtrudeGeometry(corner, { depth: 0.006, bevelEnabled: false, curveSegments: 5 });
      const cornerY = baseDepth + rimDepth + rimBevel - 0.003;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const quadrant = sz < 0 ? (sx > 0 ? 0 : 1) : (sx < 0 ? 2 : 3);
          trimParts.push(brassCorner.clone().rotateZ(quadrant * Math.PI / 2)
            .rotateX(-Math.PI / 2).translate(sx * (w - r), cornerY, sz * (d - r)));
          trimParts.push(new THREE.BoxGeometry(0.012, 0.1, 0.16).translate(sx * (w + 0.016), 0.13, sz * (d - 0.12)));
          trimParts.push(new THREE.CylinderGeometry(0.012, 0.012, 0.006, 10).rotateZ(Math.PI / 2).translate(sx * (w + 0.024), 0.13, sz * (d - 0.12)));
        }
        trimParts.push(new THREE.TorusGeometry(0.09, 0.012, 6, 16, Math.PI).rotateY(Math.PI / 2).translate(sx * (w + 0.02), 0.13, 0));
      }
      brassCorner.dispose();
      const unindexedTrim = trimParts.map((geometry) => {
        if (!geometry.index) return geometry;
        const unindexed = geometry.toNonIndexed();
        geometry.dispose();
        return unindexed;
      });
      const trim = mergeGeometries(unindexedTrim);
      unindexedTrim.forEach((geometry) => geometry.dispose());
      const profile: THREE.Vector2[] = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * (Math.PI / 2);
        profile.push(new THREE.Vector2(Math.cos(a) * 1, 0.02 + Math.pow(Math.sin(a), DOME_CURVE) * DOME_RISE));
      }
      const skirtRadius = 1.02;
      profile.unshift(new THREE.Vector2(skirtRadius, -0.01), new THREE.Vector2(skirtRadius, 0.02));
      const latheCloche = (points: THREE.Vector2[]): THREE.LatheGeometry => {
        const geometry = new THREE.LatheGeometry(points, 64);
        const positions = geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++) {
          const [x, z] = domePlan(positions.getX(i), positions.getZ(i), DOME_RX, DOME_RZ);
          positions.setXYZ(i, x, positions.getY(i), z);
        }
        recomputeLatheNormals(geometry);
        return geometry;
      };
      const dome = latheCloche(profile);
      // Share the skirt's angular samples so the band overlaps it along each facet.
      const band = latheCloche([
        [-0.006, -0.008], [0.006, -0.008], [0.018, -0.002], [0.018, 0.01],
        [0.006, 0.016], [-0.006, 0.016], [-0.006, -0.008],
      ].map(([offset, y]) => new THREE.Vector2(skirtRadius + offset, y)));
      const proxy = new THREE.BoxGeometry(TRAY_L, 0.7, TRAY_D).translate(0, 0.35, 0);
      if (!trim) throw new Error('tray trim merge failed');
      this.trayGeometries = { body, inner, trim, dome, band, proxy };
      for (const g of Object.values(this.trayGeometries)) this.kit.own(g);
      const innerTex = canvasTex(512, 256, (ctx, cw, ch) => {
        woodGrain('#e6c89c', '#c39b6a', '#f6e2c2', 31)(ctx, cw, ch);
        ctx.strokeStyle = '#b8914f';
        ctx.lineWidth = 3;
        ctx.strokeRect(10, 10, cw - 20, ch - 20);
        ctx.strokeStyle = 'rgba(31,94,79,0.55)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(17, 17, cw - 34, ch - 34);
      });
      innerTex.wrapS = innerTex.wrapT = THREE.ClampToEdgeWrapping;
      this.trayMaterials = {
        lacquer: this.kit.own(new THREE.MeshPhysicalMaterial({ color: PALETTE.emerald, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1 })),
        inner: this.kit.own(new THREE.MeshStandardMaterial({ map: this.kit.own(innerTex), roughness: 0.55 })),
      };
    }
    const G = this.trayGeometries;
    const Mt = this.trayMaterials;
    if (!Mt) throw new Error('tray materials missing');
    const root = new THREE.Group();
    const body = new THREE.Mesh(G.body, Mt.lacquer);
    body.position.y = BELT_Y;
    body.castShadow = body.receiveShadow = true;
    const inner = new THREE.Mesh(G.inner, Mt.inner);
    inner.position.y = BELT_Y + TRAY_FLOOR;
    const trim = new THREE.Mesh(G.trim, this.kit.mat('brass'));
    trim.position.y = BELT_Y;
    trim.castShadow = true;
    inner.receiveShadow = true;
    const content = new THREE.Group();
    content.position.y = BELT_Y + TRAY_FLOOR;
    const dome = new THREE.Group();
    const shell = new THREE.Mesh(G.dome, this.makeDomeMaterial());
    shell.castShadow = shell.receiveShadow = true;
    const footRing = new THREE.Mesh(G.band, this.kit.mat('brass'));
    const knob = new THREE.Mesh(this.kit.knob(), this.kit.mat('coral'));
    knob.position.y = 0.468;
    knob.castShadow = true;
    const proxy = new THREE.Mesh(G.proxy, this.hidden);
    proxy.userData.dome = true;
    dome.add(shell, footRing, knob, proxy);
    dome.position.y = DOME_Y;
    // The opaque dome hides nearly the whole tray. Fill depth with it first,
    // then draw the insert before the lacquer underneath. The slats come last.
    shell.renderOrder = 1;
    inner.renderOrder = 2;
    body.renderOrder = 3;
    root.add(body, inner, trim, content, dome);
    scene.add(root);
    return { root, content, dome, domeOpen: 0, domeTarget: 0, domeFrom: 0, domeT: 1, hover: 0, steamed: false, seat: 0 };
  }

  /** Kaiten plate: footed ivory porcelain with a raised rim and a band in the dish family colour. Well at y = 0.03. */
  smallPlate(color: string): THREE.Mesh {
    this.smallPlateGeo ??= this.kit.own(new THREE.LatheGeometry([
      [0, 0.004], [0.162, 0.004], [0.173, 0], [0.2, 0], [0.21, 0.01], [0.241, 0.02],
      [0.276, 0.031], [0.299, 0.047], [0.31, 0.057], [0.309, 0.065], [0.302, 0.071], [0.29, 0.071],
      [0.279, 0.063], [0.258, 0.047], [0.225, 0.033], [0.2, 0.03], [0, 0.03],
    ].map(([r, y]) => new THREE.Vector2(r, y)), 36));
    let mat = this.smallPlateMats.get(color);
    if (!mat) {
      const tex = this.kit.own(canvasTex(1, 32, (ctx, w, h) => {
        ctx.fillStyle = '#f3ebd8';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#bd966d';
        ctx.fillRect(0, h * 0.76, w, h * 0.18);
        ctx.fillStyle = color;
        ctx.fillRect(0, h * 0.274, w, h * 0.246);
        ctx.globalAlpha = 0.54;
        ctx.fillRect(0, h * 0.216, w, h * 0.035);
      }));
      tex.wrapT = THREE.ClampToEdgeWrapping;
      mat = this.kit.own(new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.1 }));
      this.smallPlateMats.set(color, mat);
    }
    const ceramic = new THREE.Mesh(this.smallPlateGeo, mat);
    ceramic.castShadow = ceramic.receiveShadow = true;
    return ceramic;
  }

  dishProxyGeo(): THREE.BufferGeometry {
    this.proxyGeo ??= this.kit.own(new THREE.BoxGeometry(1.05, 0.62, 1.0).translate(0, 0.31, 0));
    return this.proxyGeo;
  }

  /**
   * Opponent seat template (cloned per seat): placemat, a joined hinoki stand lifting its stoneware platter above
   * the domed trays, a hot-water tap and condiment caddy at the belt edge, and a stool with a seigaiha cushion.
   */
  makeSeatFurniture(): THREE.Group {
    if (this.seatFurniture) return this.seatFurniture.clone(true);
    const root = new THREE.Group();
    const mat = this.placemat(4.2, 1.3);
    mat.position.set(0, MAT_Y, 0.15);
    root.add(mat);
    // Only the stand casts: fittings and the stool sit in the counter's shadow anyway.
    const b = new Batch(false);
    const K = this.kit;
    const top = COUNTER_Y + 0.3;
    const at = (x: number, y: number, z: number, yaw = 0): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
    const shelfThickness = 0.055;
    const legHeight = top - shelfThickness - MAT_TOP;
    b.add(new RoundedBoxGeometry(3.8, shelfThickness, 1.2, 1, 0.02), K.mat('hinoki'), at(0, top - shelfThickness / 2, 0.05), { uv: { scale: 1.6, grain: 0 }, cast: true });
    for (const x of [-1.5, 1.5]) {
      b.add(new RoundedBoxGeometry(0.17, legHeight, 0.8, 1, 0.022), K.mat('walnut'), at(x, MAT_TOP + legHeight / 2, 0.05), { uv: { scale: 1, grain: 1 }, cast: true });
      for (const z of [-0.35, 0.45]) b.add(new THREE.BoxGeometry(0.086, 0.045, 0.022), K.mat('hinoki'), at(x, COUNTER_Y + 0.127, z));
    }
    // Fittings stay near the seat centre: at 8 seats the neighbours' ends reach into the own seat's counter.
    addHotWaterTap(b, K, at(0.95, COUNTER_Y, -0.68));
    addCaddy(b, K, at(-0.95, COUNTER_Y, -0.68));
    const stoolProfile = (pts: [number, number][]): THREE.LatheGeometry => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 28);
    const shell = stoolProfile([[0, -0.096], [0.37, -0.096], [0.443, -0.081], [0.498, -0.043], [0.534, -0.02],
      [0.552, 0.017], [0.549, 0.045], [0.528, 0.064], [0.496, 0.07], [0, 0.07]]);
    const cushion = stoolProfile([[0, 0.058], [0.48, 0.058], [0.513, 0.07], [0.527, 0.091], [0.518, 0.114],
      [0.523, 0.122], [0.514, 0.133], [0.482, 0.154], [0.39, 0.172], [0.29, 0.18], [0, 0.18]]);
    b.add(shell, K.mat('walnut'), at(0, STOOL_Y, STOOL_Z), { uv: { scale: 0.95, grain: 0 } });
    b.add(cushion, K.mat('cushion'), at(0, STOOL_Y, STOOL_Z), { uv: { scale: 0.73, grain: 0 } });
    const heelY = STOOL_FLOOR + 0.06;
    const seatY = STOOL_Y - 0.044;
    const heelR = 0.468;
    const mortiseR = 0.329;
    const railY = STOOL_FLOOR + 0.58;
    const railR = THREE.MathUtils.lerp(heelR, mortiseR, (railY - heelY) / (seatY - heelY));
    const foot = new THREE.CylinderGeometry(0.044, 0.049, 0.04, 10);
    const leg = new THREE.CylinderGeometry(0.06, 0.038, 1, 10);
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const x = Math.cos(a);
      const z = Math.sin(a);
      const bottom = new THREE.Vector3(x * heelR, heelY, STOOL_Z + z * heelR);
      const end = new THREE.Vector3(x * mortiseR, seatY, STOOL_Z + z * mortiseR);
      const d = end.clone().sub(bottom);
      const rotation = new THREE.Quaternion().setFromUnitVectors(up, d.clone().normalize());
      const m = new THREE.Matrix4().compose(bottom.clone().lerp(end, 0.5), rotation, new THREE.Vector3(1, d.length(), 1));
      b.add(leg, K.mat('walnut'), m, { uv: { scale: 1, grain: 1 } });
      b.add(foot, K.mat('steelDark'), at(bottom.x, heelY - 0.02, bottom.z));
    }
    b.add(new THREE.TorusGeometry(railR, 0.022, 7, 32).rotateX(Math.PI / 2), K.mat('brass'), at(0, railY, STOOL_Z));
    // Dessert shelf stand: two walnut posts on the counter behind the platter.
    for (const x of [-0.62, 0.62]) {
      b.add(new RoundedBoxGeometry(0.05, SHELF_Y, 0.05, 1, 0.01), K.mat('walnut'), at(x, COUNTER_Y + SHELF_Y / 2, SHELF_Z), { uv: { scale: 1, grain: 1 } });
    }
    b.flush(root);
    // Kept desserts wait on a shelf on its stand, where domes and dishes never hide them.
    const desserts = this.dessertBoard(SEAT_BOARD, false);
    desserts.name = 'seat-desserts';
    desserts.position.set(0, COUNTER_Y + SHELF_Y, SHELF_Z);
    root.add(desserts);
    const plate = new THREE.Group();
    plate.name = 'seat-plate';
    plate.position.set(0, top, 0.05);
    plate.rotation.y = Math.PI; // dishes face the middle of the restaurant (towards the camera)
    const platter = new THREE.Mesh(K.seatPlatter(), K.mat('stoneware'));
    platter.receiveShadow = true;
    plate.add(platter);
    root.add(plate);
    this.seatFurniture = root;
    return root.clone(true);
  }

  specialFlag(): THREE.Group {
    if (this.flagTemplate) return this.flagTemplate.clone(true);
    this.flagMat ??= new THREE.MeshStandardMaterial({
      map: canvasTex(1, 64, (ctx, w, h) => {
        ['#ff5d5d', '#ff9f43', '#ffd84d', '#62c46b', '#4fa3ff', '#9b6bff'].forEach((c, i) => {
          ctx.fillStyle = c;
          ctx.fillRect(0, (i * h) / 6, w, h / 6 + 1);
        });
      }),
      side: THREE.DoubleSide,
      roughness: 0.6,
    });
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.9, 6), new THREE.MeshStandardMaterial({ color: '#e7cfa6' }));
    pole.position.y = 0.45;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.2), this.flagMat);
    flag.position.set(0.17, 0.78, 0);
    g.add(pole, flag);
    g.position.set(0.42, 0, -0.2);
    g.rotation.z = -0.1;
    this.flagTemplate = g;
    return g.clone(true);
  }

  /** Collects template meshes and unattached materials so SushiScene.dispose() frees every GPU handle. */
  collectDisposables(collect: (o: THREE.Object3D) => void, mats: Set<THREE.Material>): void {
    this.seatFurniture?.traverse(collect);
    this.flagTemplate?.traverse(collect);
    if (this.matMaterial) mats.add(this.matMaterial); // only seat mats use it once the own mat has its offset copy
  }
}
