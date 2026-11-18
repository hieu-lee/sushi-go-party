/**
 * How each seat buddy looks at the table. Its UI portrait is public/avatars/<avatar>.png, rendered from this by
 * scripts/render-avatar-icons.js.
 */
import type { Avatar } from '../shared/avatars';

export interface AvatarLook {
  label: string;
  /** Dish model (see food.ts) and its variant, drawn bare (without what it is served on). */
  type: string;
  variant?: number;
  /** Colour of its little arms and feet. */
  limb: string;
  /**
   * Shoulders: height as a fraction of the body's, how far out as a fraction of its half width, and how far forward as
   * a fraction of its half depth (forward where a topping drapes over the sides).
   */
  shoulder: [number, number, number];
}

export const AVATAR_LOOKS: Readonly<Record<Avatar, AvatarLook>> = {
  nigiri: { label: 'Salmon Nigiri', type: 'nigiri', variant: 2, limb: '#f7f2e6', shoulder: [0.22, 0.66, 1.05] },
  maki: { label: 'Maki', type: 'maki-roll', variant: 1, limb: '#2b302c', shoulder: [0.42, 0.98, 0.2] },
  onigiri: { label: 'Onigiri', type: 'onigiri', variant: 1, limb: '#f7f2e6', shoulder: [0.24, 0.8, 0.45] },
  dumpling: { label: 'Dumpling', type: 'dumpling', limb: '#f6ead3', shoulder: [0.34, 0.86, 0.2] },
  tofu: { label: 'Tofu', type: 'tofu', limb: '#f4ebdd', shoulder: [0.4, 0.98, 0.2] },
  pudding: { label: 'Pudding', type: 'pudding', limb: '#efb94d', shoulder: [0.3, 0.92, 0.2] },
  tea: { label: 'Green Tea', type: 'tea', limb: '#86b994', shoulder: [0.45, 0.98, 0.2] },
  miso: { label: 'Miso Soup', type: 'miso-soup', limb: '#c22516', shoulder: [0.5, 0.9, 0.2] },
};
