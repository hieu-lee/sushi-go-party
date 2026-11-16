/** Cached procedural food models, backed by independently editable dish recipes. */
import * as THREE from 'three';
import { Builder, compact, hashString, disposeCoreResources } from './food-core';
import type { FoodOptions, Recipe } from './food-core';
export type { FoodOptions, FoodDetail } from './food-core';
import { nigiri } from './food-assets/nigiri';
import { makiRoll } from './food-assets/maki-roll';
import { uramaki } from './food-assets/uramaki';
import { temaki } from './food-assets/temaki';
import { tempura } from './food-assets/tempura';
import { sashimi } from './food-assets/sashimi';
import { dumpling } from './food-assets/dumpling';
import { eel } from './food-assets/eel';
import { tofu } from './food-assets/tofu';
import { onigiri } from './food-assets/onigiri';
import { edamame } from './food-assets/edamame';
import { misoSoup } from './food-assets/miso-soup';
import { chopsticksProp } from './food-assets/chopsticks';
import { soySauce } from './food-assets/soy-sauce';
import { tea } from './food-assets/tea';
import { menuProp } from './food-assets/menu';
import { spoonProp } from './food-assets/spoon';
import { specialOrder } from './food-assets/special-order';
import { takeoutBox } from './food-assets/takeout-box';
import { flipped } from './food-assets/flipped';
import { wasabi } from './food-assets/wasabi';
import { pudding } from './food-assets/pudding';
import { greenTeaIceCream } from './food-assets/green-tea-ice-cream';
import { fruit } from './food-assets/fruit';
import { fallback } from './food-assets/fallback';

export const FOOD_KEYS = [
  'nigiri', 'maki-roll', 'temaki', 'uramaki', 'tempura', 'sashimi', 'dumpling', 'eel', 'tofu', 'onigiri', 'edamame',
  'miso-soup', 'chopsticks', 'soy-sauce', 'tea', 'menu', 'spoon', 'special-order', 'takeout-box', 'wasabi', 'pudding',
  'green-tea-ice-cream', 'fruit', 'flipped',
] as const;

export type FoodKey = (typeof FOOD_KEYS)[number];

const isFoodKey = (value: string): value is FoodKey => (FOOD_KEYS as readonly string[]).includes(value);

const ALIASES: Readonly<Record<string, FoodKey>> = {
  maki: 'maki-roll', makiroll: 'maki-roll', 'miso': 'miso-soup', misosoup: 'miso-soup', soysauce: 'soy-sauce', soy: 'soy-sauce',
  specialorder: 'special-order', takeout: 'takeout-box', takeoutbox: 'takeout-box', 'take-out-box': 'takeout-box',
  greentea: 'green-tea-ice-cream', 'green-tea': 'green-tea-ice-cream', greenteaicecream: 'green-tea-ice-cream', 'ice-cream': 'green-tea-ice-cream',
  'face-down': 'flipped', facedown: 'flipped', back: 'flipped', 'card-back': 'flipped', dumplings: 'dumpling', gyoza: 'dumpling',
  'egg-nigiri': 'nigiri', 'salmon-nigiri': 'nigiri', 'squid-nigiri': 'nigiri',
};

export function normalizeFoodKey(type: string): FoodKey | null {
  const kebab = type.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (isFoodKey(kebab)) return kebab;
  return ALIASES[kebab] ?? ALIASES[kebab.replace(/-/g, '')] ?? null;
}

const NIGIRI_FROM_NAME: Readonly<Record<string, number>> = { 'egg-nigiri': 1, 'salmon-nigiri': 2, 'squid-nigiri': 3 };

const templates = new Map<string, THREE.Group>();

const RECIPES: Readonly<Record<FoodKey, Recipe>> = {
  nigiri, 'maki-roll': makiRoll, temaki, uramaki, tempura, sashimi, dumpling, eel, tofu, onigiri, edamame,
  'miso-soup': misoSoup, chopsticks: chopsticksProp, 'soy-sauce': soySauce, tea, menu: menuProp, spoon: spoonProp,
  'special-order': specialOrder, 'takeout-box': takeoutBox, wasabi, pudding, 'green-tea-ice-cream': greenTeaIceCream, fruit, flipped,
};

/**
 * Build (or clone from cache) the model for a dish. `type` is a catalog key such as 'nigiri' or 'maki-roll';
 * `variant` follows the rules lane (nigiri 1/2/3, maki 1-3, uramaki 3-5, onigiri 0-3, fruit 0-5).
 * Unknown keys return a generic rice ball so the table never shows a hole.
 */
export function createFood(type: string, variant?: number, options: FoodOptions = {}): THREE.Group {
  const detail = options.detail ?? 'high';
  const key = normalizeFoodKey(type);
  const kebab = type.trim().toLowerCase().replace(/[\s_]+/g, '-');
  const v = key === 'nigiri' && variant === undefined ? NIGIRI_FROM_NAME[kebab] : variant;
  const cacheKey = `${key ?? 'fallback'}:${v ?? '-'}:${detail}`;
  let template = templates.get(cacheKey);
  if (!template) {
    const builder = new Builder(detail, hashString(cacheKey));
    (key ? RECIPES[key] : fallback)(builder, v);
    template = compact(builder.root);
    template.name = cacheKey;
    template.userData.foodKey = key ?? 'fallback';
    templates.set(cacheKey, template);
  }
  const copy = template.clone(true);
  copy.userData.foodKey = template.userData.foodKey;
  return copy;
}

/** Free per-copy GPU buffers of a food clone (instanced grain matrices). Shared geometry stays cached. */
export function releaseFood(food: THREE.Object3D): void {
  food.traverse((object) => {
    if (object instanceof THREE.InstancedMesh) object.dispose();
  });
  food.removeFromParent();
}

/** Dispose every cached template, material and texture. Safe to call more than once. */
export function disposeFoodResources(): void {
  for (const template of templates.values()) {
    template.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
      else if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
  }
  templates.clear();
  disposeCoreResources();
}
