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
}

export const AVATAR_LOOKS: Readonly<Record<Avatar, AvatarLook>> = {
  nigiri: { label: 'Salmon Nigiri', type: 'nigiri', variant: 2 },
  maki: { label: 'Maki', type: 'maki-roll', variant: 1 },
  onigiri: { label: 'Onigiri', type: 'onigiri', variant: 1 },
  dumpling: { label: 'Dumpling', type: 'dumpling' },
  tofu: { label: 'Tofu', type: 'tofu' },
  pudding: { label: 'Pudding', type: 'pudding' },
  tea: { label: 'Green Tea', type: 'tea' },
  miso: { label: 'Miso Soup', type: 'miso-soup' },
};
