/**
 * A seat buddy: the dish an opponent chose (see avatars.ts) as a little character on their stool, turning where they
 * look, their name over its head and a speaker that pops up while they talk.
 */
import * as THREE from 'three';
import type { Avatar } from '../../shared/avatars';
import { EMOTE_CATALOG, EMOTE_DURATION_MS, type EmoteId } from '../../shared/emotes';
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
/** Floating 3D emote in front of a buddy's face (turns with their head). */
const EMOTE_W = 1.24;
const EMOTE_H = 1.34;
const EMOTE_DURATION_SEC = EMOTE_DURATION_MS / 1000;

const TAG_FONT = '600 64px Outfit, "DM Sans", Arial, sans-serif';
const EMOTE_FONT = '800 34px Outfit, "DM Sans", Arial, sans-serif';
const SPEAKER_PATH = 'm11 4-6 5H2v6h3l6 5zm4 4q4 4 0 8m3-11q7 7 0 14';

/** Draws an immersive floating 3D emote (luminous radial aura + transparent sticker + callout ribbon, no boxy card). */
export function drawEmoteBubble(ctx: CanvasRenderingContext2D, w: number, h: number, emote: EmoteId, sticker: HTMLImageElement | null): void {
  const spec = EMOTE_CATALOG[emote];
  ctx.clearRect(0, 0, w, h);

  // Soft accent radial halo so the floating 3D sticker pops cleanly against both dark wood and bright lantern light.
  const cx = w / 2;
  const cy = h * 0.43;
  const aura = ctx.createRadialGradient(cx, cy, 18, cx, cy, 134);
  aura.addColorStop(0, `${spec.accent}78`);
  aura.addColorStop(0.55, `${spec.accent}2e`);
  aura.addColorStop(1, `${spec.accent}00`);
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(cx, cy, 134, 0, Math.PI * 2);
  ctx.fill();

  if (sticker) {
    const size = 236;
    ctx.save();
    ctx.shadowColor = 'rgba(18, 10, 6, 0.55)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.drawImage(sticker, (w - size) / 2, 24, size, size);
    ctx.restore();
    if (ctx.canvas && 'dataset' in ctx.canvas) ctx.canvas.dataset.stickerLoaded = emote;
  }

  // Sleek comic callout ribbon tucked under the floating sticker.
  const pillW = w - 44;
  const pillH = 48;
  const pillX = (w - pillW) / 2;
  const pillY = h - pillH - 20;
  ctx.save();
  ctx.shadowColor = 'rgba(18, 10, 6, 0.48)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = '#23160f';
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = spec.accent;
  ctx.stroke();
  ctx.fillStyle = '#fffaf2';
  ctx.font = EMOTE_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.callout, w / 2, pillY + pillH / 2 + 1);
}

/** Creates a cached floating emote texture for `emote`, updated in place when its PNG finishes loading. */
export function createEmoteTexture(
  emote: EmoteId,
  onUpdated?: () => void,
): { tex: THREE.CanvasTexture; retryIfFailed: () => void } {
  const tex = canvasTex(320, 360, (ctx, w, h) => drawEmoteBubble(ctx, w, h, emote, null));
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  let state: 'idle' | 'loading' | 'loaded' | 'failed' = 'idle';
  const load = (): void => {
    if (state === 'loading' || state === 'loaded') return;
    if (typeof Image === 'undefined' || typeof document === 'undefined') return;
    state = 'loading';
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      state = 'loaded';
      const canvas = tex.image;
      if (canvas instanceof HTMLCanvasElement) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          drawEmoteBubble(ctx, canvas.width, canvas.height, emote, img);
          tex.needsUpdate = true;
          onUpdated?.();
        }
      }
    };
    img.onerror = () => {
      state = 'failed';
    };
    img.src = new URL(EMOTE_CATALOG[emote].image, document.baseURI).href;
  };
  load();
  return {
    tex,
    retryIfFailed: () => {
      if (state === 'failed') load();
    },
  };
}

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
  private readonly emoteSprite: THREE.Sprite;
  private readonly height: number;
  /** Forward distance in `this.turn` local +z so the floating emote appears right in front of the buddy's face. */
  private readonly faceFront: number;
  private readonly phase: number;
  private name = '';
  private goalYaw = 0;
  private goalPitch = 0;
  private yaw = 0;
  private pitch = 0;
  private talking = false;
  private talk = 0;
  private activeEmote: EmoteId | null = null;
  private emoteStartedAt = 0;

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
    this.faceFront = depth * 0.52 + 0.56;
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
    // Attach the emote to `this.turn` in front of the buddy's face (+z in turn space) so turning to look left/right
    // at another player swings the active emote with their face toward that player.
    this.emoteSprite = new THREE.Sprite(spriteMaterial(null));
    this.emoteSprite.center.set(0.5, 0.5);
    this.emoteSprite.position.set(0, this.height * 0.62, this.faceFront);
    this.emoteSprite.renderOrder = 3;
    this.emoteSprite.visible = false;
    this.turn.add(this.emoteSprite);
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

  /** Pops a floating emote in front of this buddy's face and plays its physical reaction animation. */
  triggerEmote(emote: EmoteId, texture: THREE.Texture, startedAt = performance.now()): void {
    this.activeEmote = emote;
    this.emoteStartedAt = startedAt;
    const mat = this.emoteSprite.material;
    if (mat.map !== texture) {
      mat.map = texture;
      mat.needsUpdate = true;
    }
    this.emoteSprite.visible = true;
  }

  /**
   * One frame: turn towards the goal, idle (breathing, sway, a hop now and then), bob while talking,
   * and play any active emote reaction. `motion` is 0 with reduced motion (no idle, look snaps).
   * Returns whether the buddy is still turning, emoting, or easing its badge.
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
    let hop = hopT < 0.05 ? Math.sin((hopT / 0.05) * Math.PI) * motion : 0;
    this.talk = THREE.MathUtils.damp(this.talk, this.talking ? 1 : 0, 10, dt);
    const chatter = Math.abs(Math.sin(t * 11)) * this.talk * motion;

    let extraX = 0;
    let extraY = 0;
    let extraRotX = 0;
    let extraRotZ = 0;
    let extraSquash = 0;

    if (this.activeEmote !== null) {
      const a = Math.max(0, (performance.now() - this.emoteStartedAt) / 1000);
      if (a >= EMOTE_DURATION_SEC) {
        this.activeEmote = null;
        this.emoteSprite.visible = false;
        this.emoteSprite.material.opacity = 1;
        this.emoteSprite.material.rotation = 0;
      } else {
        const left = EMOTE_DURATION_SEC - a;
        // Elastic pop-in (0..0.22s), buoyant hold, soft pop-out (last 0.35s).
        let popScale = 1;
        let opacity = 1;
        if (motion) {
          if (a < 0.14) popScale = (a / 0.14) * 1.18;
          else if (a < 0.26) popScale = 1.18 - ((a - 0.14) / 0.12) * 0.18;
          else if (left < 0.35) {
            const k = left / 0.35;
            popScale = 0.72 + 0.28 * k;
            opacity = k;
          }
        } else if (left < 0.25) {
          opacity = left / 0.25;
        }
        const floatY = Math.sin(a * 6.5) * 0.05 * motion;
        // Distinct physical buddy dance + floating emote accent motion per emote (fades cleanly in last 0.35s).
        const dance = motion * Math.min(1, left / 0.35);
        let spriteShakeX = 0;
        let spriteRoll = Math.sin(a * 7.5) * 0.06 * motion;
        switch (this.activeEmote) {
          case 'smug':
            extraRotZ = Math.sin(a * 3.8) * 0.16 * dance;
            extraRotX = -0.14 * Math.sin(a * 5.2) * dance;
            extraY = Math.abs(Math.sin(a * 3.8)) * 0.06 * this.height * dance;
            spriteRoll = Math.sin(a * 3.8) * 0.1 * dance;
            break;
          case 'rage':
            extraX = Math.sin(a * 48) * 0.07 * dance;
            extraRotZ = Math.sin(a * 36) * 0.18 * dance;
            extraY = Math.abs(Math.sin(a * 16)) * 0.12 * this.height * dance;
            extraSquash = Math.sin(a * 24) * 0.09 * dance;
            spriteShakeX = Math.sin(a * 48) * 0.06 * dance;
            spriteRoll = Math.sin(a * 34) * 0.11 * dance;
            hop = 0;
            break;
          case 'cry':
            extraRotX = 0.28 * dance;
            extraRotZ = Math.sin(a * 22) * 0.07 * dance;
            extraSquash = (-0.12 + Math.sin(a * 14) * 0.04) * dance;
            spriteShakeX = Math.sin(a * 26) * 0.025 * dance;
            hop = 0;
            break;
          case 'laugh':
            extraY = Math.abs(Math.sin(a * 13)) * 0.22 * this.height * dance;
            extraRotZ = Math.sin(a * 13) * 0.22 * dance;
            extraRotX = -0.16 * Math.abs(Math.sin(a * 13)) * dance;
            extraSquash = Math.sin(a * 26) * 0.1 * dance;
            spriteRoll = Math.sin(a * 13) * 0.12 * dance;
            hop = 0;
            break;
          case 'shock': {
            const recoil = Math.exp(-a * 3.2);
            extraY = (recoil * 0.34 + Math.abs(Math.sin(a * 18)) * 0.05) * this.height * dance;
            extraRotX = -0.34 * recoil * dance;
            extraRotZ = Math.sin(a * 26) * 0.14 * recoil * dance;
            extraSquash = (0.18 * recoil - 0.06 * Math.sin(a * 18)) * dance;
            spriteRoll = Math.sin(a * 24) * 0.14 * recoil * dance;
            hop = 0;
            break;
          }
        }
        const pitchY = Math.sin(this.pitch) * this.faceFront * 0.45;
        const pitchZ = Math.cos(this.pitch * 0.45) * this.faceFront;
        this.emoteSprite.visible = true;
        this.emoteSprite.position.set(spriteShakeX, this.height * 0.78 + pitchY + floatY, pitchZ);
        this.emoteSprite.scale.set(EMOTE_W * popScale, EMOTE_H * popScale, 1);
        this.emoteSprite.material.opacity = opacity;
        this.emoteSprite.material.rotation = spriteRoll;
      }
    }

    this.body.rotation.set(lean + extraRotX, 0, Math.sin(t * 0.8) * 0.035 * motion + extraRotZ);
    this.body.position.set(extraX, hop * 0.14 * this.height + chatter * 0.04 + extraY, 0);
    const squash = breathe + chatter * 0.03 - hop * 0.04 + extraSquash;
    this.body.scale.set(1 - squash * 0.5, 1 + squash, 1 - squash * 0.5);
    this.shadow.material.opacity = Math.max(0.25, 1 - (hop + extraY / Math.max(0.5, this.height)) * 0.45);
    this.speaker.visible = this.talk > 0.02;
    const pop = this.talk * (1 + Math.sin(t * 9) * 0.06 * motion);
    this.speaker.scale.set(SPEAKER_H * pop, SPEAKER_H * pop, 1);
    return (
      this.activeEmote !== null ||
      Math.abs(dYaw) > 1e-3 ||
      Math.abs(this.goalPitch - this.pitch) > 1e-3 ||
      Math.abs(this.talk - (this.talking ? 1 : 0)) > 0.01
    );
  }

  dispose(): void {
    releaseFood(this.food);
    this.shadow.material.dispose();
    this.tag.material.map?.dispose();
    this.tag.material.dispose();
    this.speaker.material.dispose();
    this.emoteSprite.material.dispose();
    this.root.removeFromParent();
  }
}
