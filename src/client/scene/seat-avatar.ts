/**
 * A seat buddy: the dish an opponent chose (see avatars.ts) as a little character on their stool, turning where they
 * look, their name over its head and a speaker that pops up while they talk.
 */
import * as THREE from 'three';
import type { Avatar } from '../../shared/avatars';
import { AVATAR_LOOKS } from '../avatars';
import { createFood, foodBounds, releaseFood } from './food';
import { keepSharp } from './post';
import { canvasTex, PALETTE } from './restaurant';

/** Footprint of a buddy (world units): the square root of its front area, capped in width so neighbours keep apart. */
const SIZE = 2.0;
const MAX_WIDTH = 2.4;
/** Its resting lean towards its own tray, and how much of the seat's tilt its body follows (it leans, never flips). */
const REST_LEAN = 0.16;
const LEAN_FOLLOW = 0.45;
const LEAN_MAX = 0.45;
/** Name tag: height of the tag (world units) and its gap over the buddy's head. */
const TAG_H = 0.42;
const TAG_GAP = 0.22;
const SPEAKER_H = 0.46;

const TAG_FONT = '600 64px Outfit, "DM Sans", Arial, sans-serif';
const SPEAKER_PATH = 'm11 4-6 5H2v6h3l6 5zm4 4q4 4 0 8m3-11q7 7 0 14';

/** The speaker badge, shared by every buddy of a scene: a coral disc with the UI's speaker glyph. */
export function speakerTexture(): THREE.Texture {
  const tex = canvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = PALETTE.coral;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE.ivory;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.translate(w / 2 - 34, h / 2 - 34);
    ctx.scale(68 / 24, 68 / 24);
    ctx.strokeStyle = '#fffaf0';
    ctx.lineWidth = 2.2;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke(new Path2D(SPEAKER_PATH));
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

let contact: THREE.Texture | null = null;
/** Soft round shadow under a buddy (it casts none of its own: it moves every frame). The same disc for every buddy. */
function contactTexture(): THREE.Texture {
  if (contact) return contact;
  const tex = canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(40, 20, 8, 0.55)');
    g.addColorStop(0.6, 'rgba(40, 20, 8, 0.25)');
    g.addColorStop(1, 'rgba(40, 20, 8, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  contact = tex;
  return tex;
}

const shadowGeometry = new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2);

// Lettering: FXAA would smear it (see keepSharp).
const spriteMaterial = (map: THREE.Texture | null): THREE.SpriteMaterial =>
  keepSharp(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
// Opacity is animated per buddy (its hop), so each has its own.
const shadowMaterial = (): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ map: contactTexture(), transparent: true, depthWrite: false, fog: false });

/**
 * One object drawn with each kind of material a buddy owns (contact shadow, name tag and speaker), for a scene to
 * compile with its renderer and keep until it is disposed: while they hold those shader programs, buddies built after
 * every seat was emptied (the next match) link none.
 */
export function buddyProgramKeepers(speaker: THREE.Texture): THREE.Object3D[] {
  return [new THREE.Mesh(shadowGeometry, shadowMaterial()), new THREE.Sprite(spriteMaterial(speaker))];
}

/** Shortest signed turn from angle `a` to angle `b`. */
const turnTo = (a: number, b: number): number => {
  const d = (b - a) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
};

export class SeatAvatar {
  /** Stands on the stool's cushion, facing the belt (local -z). */
  readonly root = new THREE.Group();
  private readonly turn = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly food: THREE.Group;
  private readonly shadow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly tag: THREE.Sprite;
  private readonly speaker: THREE.Sprite;
  private readonly height: number;
  private readonly phase: number;
  private name = '';
  private goalYaw = 0;
  private goalPitch = 0;
  private yaw = 0;
  private pitch = 0;
  private talking = false;
  private talk = 0;

  constructor(
    readonly avatar: Avatar,
    name: string,
    speaker: THREE.Texture,
    seed: number,
  ) {
    const look = AVATAR_LOOKS[avatar];
    const options = { detail: 'high', bare: true } as const;
    const bounds = foodBounds(look.type, look.variant, options);
    const size = bounds.getSize(new THREE.Vector3());
    const scale = Math.min(SIZE / Math.sqrt(size.x * size.y), MAX_WIDTH / Math.max(size.x, size.z));
    this.height = size.y * scale;
    const width = size.x * scale, depth = size.z * scale;
    this.food = createFood(look.type, look.variant, options);
    this.food.scale.setScalar(scale);
    // Model centred over the cushion, its lowest point on it.
    this.food.position.set(-((bounds.min.x + bounds.max.x) / 2) * scale, -bounds.min.y * scale, -((bounds.min.z + bounds.max.z) / 2) * scale);
    // It moves every frame: casting would redraw the shadow map continually.
    this.food.traverse((o) => {
      o.castShadow = false;
      o.receiveShadow = true;
    });
    this.body.add(this.food);
    this.shadow = new THREE.Mesh(shadowGeometry, shadowMaterial());
    this.shadow.scale.set(width * 0.62, 1, Math.max(depth, width * 0.6) * 0.62);
    this.shadow.position.y = 0.005;
    this.shadow.renderOrder = 1;
    this.turn.add(this.shadow);
    this.turn.add(this.body);
    this.turn.rotation.y = Math.PI;
    this.root.add(this.turn);
    this.phase = seed * 6.283;

    this.tag = new THREE.Sprite(spriteMaterial(null));
    this.tag.center.set(0.5, 0);
    this.tag.position.y = this.height + TAG_GAP;
    this.tag.renderOrder = 2;
    this.root.add(this.tag);
    this.speaker = new THREE.Sprite(spriteMaterial(speaker));
    this.speaker.center.set(0.5, 0);
    this.speaker.position.y = this.height + TAG_GAP + TAG_H + 0.06;
    this.speaker.renderOrder = 2;
    this.speaker.visible = false;
    this.root.add(this.speaker);
    this.setName(name);
  }

  setName(name: string): void {
    if (name === this.name) return;
    this.name = name;
    const material = this.tag.material;
    material.map?.dispose();
    let width = 0;
    const tex = canvasTex(640, 128, (ctx, w, h) => {
      ctx.font = TAG_FONT;
      let label = name;
      while (ctx.measureText(label).width > w - 120 && label.length > 1) label = label.slice(0, -1);
      if (label !== name) label = `${label.slice(0, -1)}…`;
      width = Math.min(w, ctx.measureText(label).width + 112);
      const x0 = (w - width) / 2;
      ctx.fillStyle = 'rgba(31, 94, 79, 0.92)';
      ctx.beginPath();
      ctx.roundRect(x0 + 4, 8, width - 8, h - 16, (h - 16) / 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.coral;
      ctx.beginPath();
      ctx.arc(x0 + 44, h / 2, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.ivory;
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x0 + 72, h / 2 + 3);
    });
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    material.map = tex;
    material.needsUpdate = true;
    this.tag.scale.set((TAG_H * 640) / 128, TAG_H, 1);
  }

  /** Where the seat now looks (its camera turn): the buddy turns to face the same way. */
  setLook(yaw: number, pitch: number): void {
    this.goalYaw = yaw;
    this.goalPitch = pitch;
  }

  /** World point between the buddy's eyes (roughly): where other buddies and gaze checks aim. */
  head(target: THREE.Vector3): THREE.Vector3 {
    this.root.updateWorldMatrix(true, false);
    return this.root.localToWorld(target.set(0, this.height * 0.55, 0));
  }

  setSpeaking(on: boolean): void {
    this.talking = on;
  }

  /**
   * One frame: turn towards the goal, idle (breathing, sway, a hop now and then), bob while talking. `motion` is 0 with
   * reduced motion (no idle, look snaps). Returns whether the buddy is still turning or the badge still easing.
   */
  update(dt: number, time: number, motion: number): boolean {
    const rate = motion ? 7 : 60;
    const dYaw = turnTo(this.yaw, this.goalYaw);
    this.yaw += dYaw * (1 - Math.exp(-rate * dt));
    this.pitch = THREE.MathUtils.damp(this.pitch, this.goalPitch, rate, dt);
    this.turn.rotation.y = Math.PI + this.yaw;
    const lean = THREE.MathUtils.clamp(REST_LEAN - this.pitch * LEAN_FOLLOW, -LEAN_MAX, LEAN_MAX);
    const t = time + this.phase;
    const breathe = Math.sin(t * 2.1) * 0.025 * motion;
    // A small hop every 9 s or so, out of step between seats.
    const hopT = (t * 0.11) % 1;
    const hop = hopT < 0.05 ? Math.sin((hopT / 0.05) * Math.PI) * motion : 0;
    this.talk = THREE.MathUtils.damp(this.talk, this.talking ? 1 : 0, 10, dt);
    const chatter = Math.abs(Math.sin(t * 11)) * this.talk * motion;
    this.body.rotation.set(lean, 0, Math.sin(t * 0.8) * 0.035 * motion);
    this.body.position.y = hop * 0.14 * this.height + chatter * 0.04;
    const squash = breathe + chatter * 0.03 - hop * 0.04;
    this.body.scale.set(1 - squash * 0.5, 1 + squash, 1 - squash * 0.5);
    this.shadow.material.opacity = 1 - hop * 0.45;
    this.speaker.visible = this.talk > 0.02;
    const pop = this.talk * (1 + Math.sin(t * 9) * 0.06 * motion);
    this.speaker.scale.set(SPEAKER_H * pop, SPEAKER_H * pop, 1);
    return Math.abs(dYaw) > 1e-3 || Math.abs(this.goalPitch - this.pitch) > 1e-3 || Math.abs(this.talk - (this.talking ? 1 : 0)) > 0.01;
  }

  dispose(): void {
    releaseFood(this.food);
    this.shadow.material.dispose();
    this.tag.material.map?.dispose();
    this.tag.material.dispose();
    this.speaker.material.dispose();
    this.root.removeFromParent();
  }
}
