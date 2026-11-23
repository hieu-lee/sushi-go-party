/**
 * Chopstick grip geometry and obstacle-clearance solver.
 *
 * Computes exact chopstick tip positions, spread, approach angle, and elevation for both pinch grips
 * (nigiri, rolls, dumplings, etc.) and rim grips (bowls, cups), while keeping both shafts clear of
 * neighbouring dishes and the own tray's raised rim.
 */
import * as THREE from 'three';
import {
  AXIS_Y, HAND_OFFSET, RIM_LIP, RIM_ROOMS, RIM_WALL, STICK_MAX_ELEVATION, STICK_MIN_ELEVATION,
  STICK_TIP, TRAY_D, TRAY_L, TRAY_RIM_TOP, TRAY_RIM_W, gripSlices,
} from './constants';
import { foodOutlines, OUTLINE_STEPS, type FoodOutline } from './food';
import { HAND_GAP, STICK_LEN, STICK_R1, stickRadius, TIP_R1, type StickPose } from './motion';
import { BELT_Y } from './restaurant';
import type { Dish, Tray } from './types';

export interface GripContext {
  seatCamera: Readonly<THREE.Matrix4>;
  camPos: Readonly<THREE.Vector3>;
  ownTray: () => Tray | undefined;
  obstacles: () => Iterable<Dish>;
  restAt: Readonly<THREE.Vector3>;
  restDir: Readonly<THREE.Vector3>;
}

export function stickElevation(slope: number): number {
  return THREE.MathUtils.clamp(Math.atan(slope), STICK_MIN_ELEVATION, STICK_MAX_ELEVATION);
}

export class GripSolver {
  private readonly handR3 = new THREE.Vector3();
  private readonly handU3 = new THREE.Vector3();
  private readonly handB3 = new THREE.Vector3();
  private readonly handP3 = new THREE.Vector3();

  private readonly gripS = new THREE.Vector3();
  private readonly gripX = new THREE.Vector3();
  private readonly gripZ = new THREE.Vector3();
  private readonly gripC = new THREE.Vector3();
  private readonly gripH = new THREE.Vector3();
  private readonly gripN = new THREE.Vector3();
  private readonly gripT = new THREE.Vector3();
  private readonly rimM = new THREE.Matrix4();
  private readonly rimP = new THREE.Vector3();
  private readonly rimH = new THREE.Vector3();
  private readonly pinchPoints: number[] = [];

  /** Where the hand holding the sticks is: low and right, just in front of the camera. */
  handPoint(ctx: Pick<GripContext, 'seatCamera' | 'camPos'>): THREE.Vector3 {
    const m = ctx.seatCamera.elements;
    const right = this.handR3.set(m[0], m[1], m[2]);
    const up = this.handU3.set(m[4], m[5], m[6]);
    const back = this.handB3.set(m[8], m[9], m[10]);
    return this.handP3
      .copy(ctx.camPos)
      .addScaledVector(right, HAND_OFFSET.x)
      .addScaledVector(up, HAND_OFFSET.y)
      .addScaledVector(back, -HAND_OFFSET.z);
  }

  /** The pair lying across the ceramic rest. */
  restPose(ctx: Pick<GripContext, 'restAt' | 'restDir'>, out: StickPose): StickPose {
    out.tip.set(ctx.restAt.x + STICK_TIP.x, STICK_TIP.y, ctx.restAt.z + STICK_TIP.z);
    out.axis.set(ctx.restDir.z, 0, -ctx.restDir.x).normalize().negate();
    out.back.copy(ctx.restDir);
    out.gap = out.handGap = 0.05;
    return out;
  }

  /**
   * Where the chopsticks grip dish `d` right now: tips either side of the piece (pinch) or straddling its vessel's side
   * wall (rim), angled towards the hand and tilted high enough to clear the tray rim and every neighbouring dish.
   */
  gripPose(ctx: GripContext, d: Dish, open: boolean, raise: number, out: StickPose): StickPose {
    const food = d.food;
    food.updateWorldMatrix(true, false);
    const s = food.getWorldScale(this.gripS).x;
    const e = food.matrixWorld.elements;
    const ex = this.gripX.set(e[0], 0, e[2]).normalize();
    const ez = this.gripZ.set(e[8], 0, e[10]).normalize();
    const grip = d.traits.grip;
    // Grip through the centre of the model's slice at the grip height; its outline says where the surface is. Further
    // slices up to the top, and down to 15% of the model's height below the grip (where the sticks' undersides reach),
    // keep them clear. Fractions of the model, so a recipe is measured once whatever its dish's scale at the time.
    d.profile ??= foodOutlines(d.visual.type, d.visual.variant, { detail: d.visual.detail }, gripSlices(grip.at));
    const profile = d.profile;
    const outline = profile[0];
    if (!outline) return out;
    const centre = this.gripC.set(outline.x, outline.y, outline.z).applyMatrix4(food.matrixWorld);
    const handAt = this.handPoint(ctx);
    const hand = this.gripH.set(handAt.x - centre.x, 0, handAt.z - centre.z);
    const handReach = hand.length();
    hand.divideScalar(handReach || 1);
    let slope: number;
    if (grip.mode === 'pinch') {
      // Come in along the piece's own axis nearest to the hand, so the sticks run along its sides instead of cutting
      // across a corner; the tips close on its surface either side, across the sticks. The axis is kept through the
      // grasp: a carried dish turning towards its slot turns the sticks with it.
      if (d.gripPlan?.mode !== 'pinch') {
        const alongX = Math.abs(hand.dot(ex)) >= Math.abs(hand.dot(ez));
        d.gripPlan = { mode: 'pinch', alongX, sign: Math.sign((alongX ? hand.dot(ex) : hand.dot(ez)) || 1) };
      }
      hand.copy(d.gripPlan.alongX ? ex : ez).multiplyScalar(d.gripPlan.sign);
      out.axis.set(hand.z, 0, -hand.x);
      // Which parts of the piece the closed pair passes beside depends on its rise (a steeper pair meets a draped fish
      // that a shallower one passes under), and the rise on the neighbours it must clear: place the closed tips for a
      // rise, steepen it for the neighbours, and place them again until it holds. Open or raised poses use the same
      // tips, so the pair comes straight down onto its grip.
      let rise = Math.tan(stickElevation((handAt.y - centre.y) / Math.max(0.5, handReach)));
      let [plus, minus] = this.pinchSides(profile, hand, out.axis, ex, ez, s, rise);
      for (let pass = 0; pass < 4; pass++) {
        const tip = this.gripT.copy(centre).addScaledVector(out.axis, (plus - minus) / 2);
        const need = Math.tan(stickElevation(Math.max(rise, this.obstacleSlope(ctx, d, tip, (plus + minus) / 2 + TIP_R1, hand))));
        if (need <= rise + 1e-4) break;
        rise = need;
        [plus, minus] = this.pinchSides(profile, hand, out.axis, ex, ez, s, rise);
      }
      out.tip.copy(centre).addScaledVector(out.axis, (plus - minus) / 2);
      out.gap = (plus + minus) / 2 + (open ? 0.07 : TIP_R1);
      out.tip.y += raise;
      slope = Math.max((handAt.y - out.tip.y) / Math.max(0.5, handReach), raise === 0 ? rise : -Infinity);
    } else {
      // Take the wall at the side, where it runs towards the hand: one tip just inside it, one just outside, and the
      // sticks lie along the rim, so the inner one clears the lip a little way along instead of having to climb over it
      // at once. The side, and how far the inner tip stands off the inner wall (further off, the wall curves into its
      // path later and the pair need not climb as steeply), are chosen as the closed pair clears most easily, and kept
      // through the grasp, so the pair never swaps sides mid-gesture.
      const wall = RIM_WALL * s;
      const wallAt = (side: number, room: number): number => {
        const n = this.gripN.set(hand.z * side, 0, -hand.x * side);
        const k = ((Math.atan2(n.dot(ez), n.dot(ex)) / (Math.PI * 2)) * OUTLINE_STEPS + OUTLINE_STEPS) % OUTLINE_STEPS;
        const i = Math.floor(k);
        return THREE.MathUtils.lerp(outline.radius[i % OUTLINE_STEPS], outline.radius[(i + 1) % OUTLINE_STEPS], k - i) * s - (wall + room) / 2;
      };
      let plan = d.gripPlan?.mode === 'rim' ? d.gripPlan : null;
      if (!plan) {
        let best = Infinity;
        for (let ri = 0; ri < RIM_ROOMS.length; ri++) {
          const room = RIM_ROOMS[ri]!;
          for (let side = 1; side >= -1; side -= 2) {
            const at = wallAt(side, room);
            const rise = this.rimRise(profile, hand, this.gripN, ex, ez, s, at, TIP_R1 + (wall + room) / 2, 0);
            if (rise < best - 1e-6) {
              best = rise;
              plan = { mode: 'rim', side, room };
            }
          }
        }
        d.gripPlan = plan;
      }
      const { side, room } = plan ?? { side: 1, room: RIM_ROOMS[0] };
      const at = wallAt(side, room);
      out.axis.copy(this.gripN);
      out.tip.copy(centre).addScaledVector(out.axis, at);
      out.gap = open ? 0.06 : TIP_R1 + (wall + room) / 2;
      out.tip.y += raise;
      slope = Math.max((handAt.y - out.tip.y) / Math.max(0.5, handReach), this.rimRise(profile, hand, out.axis, ex, ez, s, at, out.gap, raise));
    }
    // Steeper where needed to clear every other dish the sticks pass over on the way.
    const elevation = stickElevation(Math.max(slope, this.obstacleSlope(ctx, d, out.tip, out.gap, hand)));
    out.back.copy(hand).multiplyScalar(Math.cos(elevation)).addScaledVector(AXIS_Y, Math.sin(elevation)).normalize();
    out.handGap = HAND_GAP;
    return out;
  }

  /**
   * Slope at which both sticks of a rim grip (tips `gap` either side of the wall, which is `wallAt` out from the slice
   * centre along `axis`) run towards the hand with their undersides clear of the vessel and what is in it: every cut
   * point from the grip height up that a stick passes over, its inner wall included, stays under it (its tip `raise`
   * above the grip).
   */
  private rimRise(
    profile: readonly Readonly<FoodOutline>[],
    hand: THREE.Vector3,
    axis: THREE.Vector3,
    ex: THREE.Vector3,
    ez: THREE.Vector3,
    s: number,
    wallAt: number,
    gap: number,
    raise: number,
  ): number {
    const base = profile[0];
    if (!base) return 0;
    let rise = 0;
    for (let oi = 0; oi < profile.length; oi++) {
      const o = profile[oi]!;
      // Below the grip is the wall the tips straddle.
      if (o.y < base.y) continue;
      const above = (o.y - base.y) * s - raise;
      for (let pass = 0; pass < 2; pass++) {
        const pts = pass === 0 ? o.points : o.inner;
        for (let k = 0; k < OUTLINE_STEPS; k++) {
          const px = pts[k * 2] - base.x;
          const pz = pts[k * 2 + 1] - base.z;
          if (Number.isNaN(px) || Number.isNaN(pz)) continue;
          const wx = (ex.x * px + ez.x * pz) * s;
          const wz = (ex.z * px + ez.z * pz) * s;
          const u = wx * hand.x + wz * hand.z;
          if (u <= 0) continue;
          // Across from the wall between the tips; each stick closes in towards the other on its way to the hand.
          const w = wx * axis.x + wz * axis.z - wallAt;
          const r = stickRadius(u);
          const spread = gap - ((gap - HAND_GAP) * u) / STICK_LEN;
          if (Math.abs(w - spread) < r || Math.abs(w + spread) < r) rise = Math.max(rise, (above + RIM_LIP + r) / u);
        }
      }
    }
    return rise;
  }

  /**
   * How far a closed pinch reaches out either side of the grip slice's centre, across the sticks (`axis`), as the tip
   * offsets [plus, minus] less one tip radius. Each stick lies against the piece and clear of every part of it at the
   * height the stick passes there on its way to the hand (the profile around and above the grip: a nigiri's fish
   * overhanging its rice, a roll's topping), allowing for its round section, for the pair closing in towards the hand
   * and for the pair's slope `rise`.
   */
  private pinchSides(
    profile: readonly Readonly<FoodOutline>[],
    hand: THREE.Vector3,
    axis: THREE.Vector3,
    ex: THREE.Vector3,
    ez: THREE.Vector3,
    s: number,
    rise: number,
  ): [number, number] {
    const base = profile[0];
    if (!base) return [0, 0];
    const cos = Math.cos(Math.atan(rise));
    const run = STICK_LEN * cos;
    // Each slice's outline in the sticks' frame (u towards the hand, w across, height above the grip): the points along
    // the sticks (u >= 0) and, where the outline crosses the tip line, the crossing (nothing beyond the tips counts).
    const c = this.pinchPoints;
    c.length = 0;
    for (const o of profile) {
      const above = (o.y - base.y) * s;
      let prevU = NaN;
      let prevW = NaN;
      for (let k = 0; k <= OUTLINE_STEPS; k++) {
        const j = k % OUTLINE_STEPS;
        const px = o.points[j * 2] - base.x;
        const pz = o.points[j * 2 + 1] - base.z;
        const wx = (ex.x * px + ez.x * pz) * s;
        const wz = (ex.z * px + ez.z * pz) * s;
        const u = wx * hand.x + wz * hand.z;
        const w = wx * axis.x + wz * axis.z;
        if (k < OUTLINE_STEPS && u >= 0) c.push(u, w, above);
        if ((u < 0) !== (prevU < 0) && !Number.isNaN(u) && !Number.isNaN(prevU)) {
          c.push(0, prevW + ((w - prevW) * -prevU) / (u - prevU), above);
        }
        prevU = u;
        prevW = w;
      }
    }
    let plus = 0;
    let minus = 0;
    // The spread sets how fast the pair closes in; two refinements settle it.
    for (let pass = 0; pass < 3; pass++) {
      const closing = (plus + minus) / 2 + TIP_R1 - HAND_GAP;
      let p = 0;
      let m = 0;
      for (let i = 0; i < c.length; i += 3) {
        const along = c[i];
        const w = c[i + 1];
        const above = c[i + 2];
        // The stick's round section where it passes that point: none if it passes under it (an overhang) or over it.
        const r = stickRadius(along / cos);
        const dy = rise * along - above;
        if (Math.abs(dy) >= r) continue;
        const inward = (closing * along) / run + Math.sqrt(r * r - dy * dy) - TIP_R1;
        p = Math.max(p, w + inward);
        m = Math.max(m, -w + inward);
      }
      plus = p;
      minus = m;
    }
    return [plus, minus];
  }

  /**
   * Slope at which a pair with tips around `tip` (spread `gap`, across `hand`) running along `hand` passes over the other
   * dishes and, when the tips are inside the own tray, over its rim.
   */
  private obstacleSlope(ctx: GripContext, d: Dish, tip: THREE.Vector3, gap: number, hand: THREE.Vector3): number {
    let slope = this.trayRimSlope(ctx.ownTray(), tip, gap, hand);
    for (const other of ctx.obstacles()) {
      if (other === d || other.awaiting || !other.holder.visible) continue;
      const o = other.food;
      o.updateWorldMatrix(true, false);
      const oe = o.matrixWorld.elements;
      const os = o.getWorldScale(this.gripS).x;
      const r = (Math.max(other.bounds.max.x - other.bounds.min.x, other.bounds.max.z - other.bounds.min.z) / 2) * os;
      const dx = oe[12] - tip.x;
      const dz = oe[14] - tip.z;
      const along = dx * hand.x + dz * hand.z;
      const side = Math.abs(dx * hand.z - dz * hand.x);
      if (along <= 0 || side > r + gap + STICK_R1) continue;
      const top = oe[13] + other.bounds.max.y * os + STICK_R1 + 0.02;
      slope = Math.max(slope, (top - tip.y) / Math.max(0.05, along - r));
    }
    return slope;
  }

  /** Slope at which both sticks, from tips inside the own tray, clear its rim where they leave it (underside over its top). */
  private trayRimSlope(own: Tray | undefined, tip: THREE.Vector3, gap: number, hand: THREE.Vector3): number {
    if (!own) return -Infinity;
    own.root.updateWorldMatrix(true, false);
    const inv = this.rimM.copy(own.root.matrixWorld).invert();
    const p = this.rimP.copy(tip).applyMatrix4(inv);
    const h = this.rimH.copy(hand).transformDirection(inv);
    const ix = TRAY_L / 2 - TRAY_RIM_W;
    const iz = TRAY_D / 2 - TRAY_RIM_W;
    if (Math.abs(p.x) >= ix || Math.abs(p.z) >= iz) return -Infinity;
    let slope = -Infinity;
    for (const side of [1, -1]) {
      // This stick's start, across the pair from the tip midpoint; where it leaves the rim's inner edge.
      const x = p.x + h.z * gap * side;
      const z = p.z - h.x * gap * side;
      const tx = h.x > 1e-6 ? (ix - x) / h.x : h.x < -1e-6 ? (-ix - x) / h.x : Infinity;
      const tz = h.z > 1e-6 ? (iz - z) / h.z : h.z < -1e-6 ? (-iz - z) / h.z : Infinity;
      const t = Math.max(0.02, Math.min(tx, tz));
      if (!Number.isFinite(t)) continue;
      slope = Math.max(slope, (BELT_Y + TRAY_RIM_TOP + RIM_LIP + stickRadius(t) - p.y) / t);
    }
    return slope;
  }
}
