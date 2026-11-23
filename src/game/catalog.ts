/**
 * Static Sushi Go Party! catalog: every dish family, its card variants, colors,
 * player restrictions, deck composition and the official preset menus.
 * Rules text comes from references/official-rules.txt.
 */

export const NIGIRI_KEY = 'nigiri' as const;
export const ROLL_KEYS = ['maki-roll', 'temaki', 'uramaki'] as const;
export const APPETIZER_KEYS = ['tempura', 'sashimi', 'dumpling', 'eel', 'tofu', 'onigiri', 'edamame', 'miso-soup'] as const;
export const SPECIAL_KEYS = ['chopsticks', 'soy-sauce', 'tea', 'menu', 'spoon', 'special-order', 'takeout-box', 'wasabi'] as const;
export const DESSERT_KEYS = ['pudding', 'green-tea-ice-cream', 'fruit'] as const;
export const DISH_KEYS = [NIGIRI_KEY, ...ROLL_KEYS, ...APPETIZER_KEYS, ...SPECIAL_KEYS, ...DESSERT_KEYS] as const;

export type DishKey = (typeof DISH_KEYS)[number];
export type DessertKey = (typeof DESSERT_KEYS)[number];
export type DishCategory = 'nigiri' | 'roll' | 'appetizer' | 'special' | 'dessert';

export interface VariantInfo {
  /** Value stored in Card.variant. */
  variant: number;
  name: string;
  /** Copies of this exact card in the deck. */
  copies: number;
}

export interface DishInfo {
  key: DishKey;
  name: string;
  category: DishCategory;
  /** Card background color (approximated from the rulebook art). */
  color: string;
  /** Cards share a group when their backgrounds count as the same color (tea, soy sauce). */
  colorGroup: string;
  /** Short scoring / effect description for menu tiles. */
  scoring: string;
  /** Total copies of this family in the box. */
  copies: number;
  minPlayers: number;
  maxPlayers: number;
  /** Empty for dishes with one face. Card.variant is one of these `variant` values. */
  variants: readonly VariantInfo[];
}

const variants = (...entries: [number, string, number][]): VariantInfo[] =>
  entries.map(([variant, name, copies]) => ({ variant, name, copies }));

const dish = (info: Omit<DishInfo, 'variants' | 'minPlayers' | 'maxPlayers'> & Partial<Pick<DishInfo, 'variants' | 'minPlayers' | 'maxPlayers'>>): DishInfo => ({
  variants: [],
  minPlayers: 2,
  maxPlayers: 8,
  ...info,
});

/**
 * Card variants. Nigiri variant = base points (1 egg, 2 salmon, 3 squid); maki-roll variant = icons (1-3);
 * uramaki variant = icons (3-5); onigiri variant = shape index; fruit variant = icon pair index.
 * The rulebook states only family totals (12 nigiri, 12 of each roll, 8 of each appetizer, 3 of each
 * special, 15 of each dessert); the split below is a reconstruction of the physical deck.
 */
export const NIGIRI_VARIANTS = { egg: 1, salmon: 2, squid: 3 } as const;
export const ONIGIRI_SHAPES = ['circle', 'triangle', 'square', 'rectangle'] as const;
export const FRUIT_TYPES = ['watermelon', 'orange', 'pineapple'] as const;
export type FruitType = (typeof FRUIT_TYPES)[number];
/** Fruit variant -> the two fruit icons printed on the card. */
export const FRUIT_CARD_ICONS: readonly (readonly [FruitType, FruitType])[] = [
  ['watermelon', 'watermelon'],
  ['orange', 'orange'],
  ['pineapple', 'pineapple'],
  ['watermelon', 'orange'],
  ['watermelon', 'pineapple'],
  ['orange', 'pineapple'],
];

export const DISHES: Readonly<Record<DishKey, DishInfo>> = {
  nigiri: dish({
    key: 'nigiri', name: 'Nigiri', category: 'nigiri', color: '#fdc820', colorGroup: 'yellow', copies: 12,
    scoring: 'Worth 1 pt (Egg), 2 pts (Salmon), or 3 pts (Squid). Tripled if placed on Wasabi.',
    variants: variants([1, 'Egg Nigiri', 4], [2, 'Salmon Nigiri', 5], [3, 'Squid Nigiri', 3]),
  }),
  'maki-roll': dish({
    key: 'maki-roll', name: 'Maki Roll', category: 'roll', color: '#e5121f', colorGroup: 'red', copies: 12,
    scoring: 'Count the rolls on each plate (1–3). Most gets 6 pts, 2nd gets 3 pts (6–8 players: 6 / 4 / 2). Ties share.',
    variants: variants([1, 'Maki Roll (1)', 4], [2, 'Maki Roll (2)', 4], [3, 'Maki Roll (3)', 4]),
  }),
  temaki: dish({
    key: 'temaki', name: 'Temaki', category: 'roll', color: '#4b0096', colorGroup: 'violet', copies: 12,
    scoring: 'Most Temaki gets +4 pts; fewest loses 4 pts (no penalty with 2 players). Ties share.',
  }),
  uramaki: dish({
    key: 'uramaki', name: 'Uramaki', category: 'roll', color: '#dcff23', colorGroup: 'chartreuse', copies: 12,
    scoring: 'Each plate has 3–5 rolls. First to reach 10 rolls clears them for 8 pts, then 5, then 2. At round end, most remaining rolls takes the next prize.',
    variants: variants([3, 'Uramaki (3)', 4], [4, 'Uramaki (4)', 4], [5, 'Uramaki (5)', 4]),
  }),
  tempura: dish({
    key: 'tempura', name: 'Tempura', category: 'appetizer', color: '#bc8dfd', colorGroup: 'lavender', copies: 8,
    scoring: 'Every pair of Tempura scores 5 pts. A single unpaired Tempura scores 0.',
  }),
  sashimi: dish({
    key: 'sashimi', name: 'Sashimi', category: 'appetizer', color: '#a1ff0c', colorGroup: 'lime', copies: 8,
    scoring: 'Every set of 3 Sashimi scores 10 pts. Fewer than 3 scores 0.',
  }),
  dumpling: dish({
    key: 'dumpling', name: 'Dumpling', category: 'appetizer', color: '#6fb2ff', colorGroup: 'sky', copies: 8,
    scoring: 'Scores more the more you collect: 1 → 1 pt, 2 → 3, 3 → 6, 4 → 10, 5+ → 15 pts total.',
  }),
  eel: dish({
    key: 'eel', name: 'Eel', category: 'appetizer', color: '#0500f5', colorGroup: 'blue', copies: 8,
    scoring: '1 Eel loses 3 pts. 2 or more Eels score 7 pts total.',
  }),
  tofu: dish({
    key: 'tofu', name: 'Tofu', category: 'appetizer', color: '#5bd30f', colorGroup: 'green', copies: 8,
    scoring: '1 Tofu scores 2 pts, 2 score 6 pts, and 3 or more score 0.',
  }),
  onigiri: dish({
    key: 'onigiri', name: 'Onigiri', category: 'appetizer', color: '#e016fe', colorGroup: 'magenta', copies: 8,
    scoring: 'Collect different shapes (circle, triangle, square, rectangle). Each set scores 1 / 4 / 9 / 16 pts for 1 / 2 / 3 / 4 shapes.',
    variants: variants([0, 'Circle Onigiri', 2], [1, 'Triangle Onigiri', 2], [2, 'Square Onigiri', 2], [3, 'Rectangle Onigiri', 2]),
  }),
  edamame: dish({
    key: 'edamame', name: 'Edamame', category: 'appetizer', color: '#6a00bd', colorGroup: 'purple', copies: 8, minPlayers: 3,
    scoring: 'Each Edamame scores 1 pt for every opponent who also took Edamame (max 4 pts each). Worth 0 if nobody else took it.',
  }),
  'miso-soup': dish({
    key: 'miso-soup', name: 'Miso Soup', category: 'appetizer', color: '#0c9f5b', colorGroup: 'emerald', copies: 8,
    scoring: 'Worth 3 pts each—unless two or more Miso Soups are played on the same turn, in which case all of them are cleared.',
  }),
  chopsticks: dish({
    key: 'chopsticks', name: 'Chopsticks', category: 'special', color: '#a0ffc3', colorGroup: 'mint', copies: 3,
    scoring: 'Use on a later turn to take 2 dishes from your tray at once, then return the Chopsticks to the tray. Worth 0 pts.',
  }),
  'soy-sauce': dish({
    key: 'soy-sauce', name: 'Soy Sauce', category: 'special', color: '#f58b4e', colorGroup: 'orange', copies: 3,
    scoring: 'Worth 4 pts each if you have the most (or tied) different dish colors on your plate (matching the menu badges; Nigiri & Wasabi share yellow).',
  }),
  tea: dish({
    key: 'tea', name: 'Tea', category: 'special', color: '#840000', colorGroup: 'maroon', copies: 3,
    scoring: 'Each Tea scores 1 pt per dish in your largest same-color group (matching the menu badges; Nigiri & Wasabi share yellow).',
  }),
  menu: dish({
    key: 'menu', name: 'Menu', category: 'special', color: '#eae77a', colorGroup: 'cream', copies: 3, maxPlayers: 6,
    scoring: 'Peek at 4 dishes from the kitchen, serve 1 right away (not another Menu), and send the rest back.',
  }),
  spoon: dish({
    key: 'spoon', name: 'Spoon', category: 'special', color: '#061c1a', colorGroup: 'black', copies: 3, minPlayers: 3,
    scoring: 'Use on a later turn to ask for any dish. The nearest player to your left who has it on their tray swaps it for your Spoon.',
  }),
  'special-order': dish({
    key: 'special-order', name: 'Special Order', category: 'special', color: '#43f698', colorGroup: 'rainbow', copies: 3, maxPlayers: 6,
    scoring: 'Copies any dish already on your plate this round (cleared if your plate is empty).',
  }),
  'takeout-box': dish({
    key: 'takeout-box', name: 'Takeout Box', category: 'special', color: '#c39e6f', colorGroup: 'tan', copies: 3,
    scoring: 'Pack any dishes from earlier turns into takeout boxes. Boxed dishes lose their effect and score 2 pts each instead.',
  }),
  wasabi: dish({
    key: 'wasabi', name: 'Wasabi', category: 'special', color: '#fdc820', colorGroup: 'yellow', copies: 3,
    scoring: 'Your next Nigiri goes on top and scores 3× points. An unused Wasabi scores 0.',
  }),
  pudding: dish({
    key: 'pudding', name: 'Pudding', category: 'dessert', color: '#f7a1c4', colorGroup: 'pink', copies: 15,
    scoring: 'Kept all game. At game end, most Pudding gets +6 pts and fewest loses 6 pts (no penalty with 2 players). Ties share.',
  }),
  'green-tea-ice-cream': dish({
    key: 'green-tea-ice-cream', name: 'Green Tea Ice Cream', category: 'dessert', color: '#3fc5bf', colorGroup: 'teal', copies: 15,
    scoring: 'Kept all game. At game end, every set of 4 scores 12 pts; leftovers score 0.',
  }),
  fruit: dish({
    key: 'fruit', name: 'Fruit', category: 'dessert', color: '#f2674e', colorGroup: 'coral', copies: 15,
    scoring: 'Kept all game; each plate holds 2 fruits (watermelon, orange, or pineapple). At game end, each fruit type scores: 0 → -2 pts, 1 → 0, 2 → 1, 3 → 3, 4 → 6, 5+ → 10 pts.',
    variants: FRUIT_CARD_ICONS.map(([a, b], variant) => ({
      variant,
      name: a === b ? `${a} x2` : `${a} + ${b}`,
      copies: variant < 3 ? 2 : 3,
    })),
  }),
};

/** Lower-right priority numbers printed on the bonus-action cards (lowest resolves first). */
export const ACTION_ORDER_NUMBERS: Readonly<Partial<Record<DishKey, readonly number[]>>> = {
  chopsticks: [1, 2, 3],
  spoon: [4, 5, 6],
  menu: [7, 8, 9],
  'takeout-box': [10, 11, 12],
};

export const isDishKey = (value: unknown): value is DishKey =>
  typeof value === 'string' && (DISH_KEYS as readonly string[]).includes(value);

export const dishName = (type: DishKey, variant?: number): string => {
  const info = DISHES[type];
  return variant === undefined ? info.name : (info.variants.find((v) => v.variant === variant)?.name ?? info.name);
};

// --- Menus -------------------------------------------------------------------------------------

/** Menu keys are plain strings on the wire; validateMenu checks them. */
export interface Menu {
  roll: string;
  appetizers: string[];
  specials: string[];
  dessert: string;
}

export interface PresetMenu {
  id: string;
  name: string;
  tagline: string;
  /** Player counts for which this preset passes validateMenu. */
  players: { min: number; max: number };
  menu: Menu;
}

/** Dish keys in play for a menu (nigiri is always included). */
export const menuDishKeys = (menu: Menu): DishKey[] => [NIGIRI_KEY, menu.roll, ...menu.appetizers, ...menu.specials, menu.dessert].filter(isDishKey);

const preset = (id: string, name: string, tagline: string, menu: Menu): PresetMenu => {
  const all = menuDishKeys(menu);
  const min = Math.max(2, ...all.map((key) => DISHES[key].minPlayers));
  const max = Math.min(8, ...all.map((key) => DISHES[key].maxPlayers));
  return { id, name, tagline, players: { min, max }, menu };
};

export const PRESET_MENUS: readonly PresetMenu[] = [
  preset('my-first-meal', 'My First Meal', 'A mellow menu that goes down easy for first time players.', {
    roll: 'maki-roll', appetizers: ['tempura', 'sashimi', 'miso-soup'], specials: ['wasabi', 'tea'], dessert: 'green-tea-ice-cream',
  }),
  preset('sushi-go', 'Sushi Go!', 'The classic menu from the original game.', {
    roll: 'maki-roll', appetizers: ['tempura', 'sashimi', 'dumpling'], specials: ['chopsticks', 'wasabi'], dessert: 'pudding',
  }),
  preset('party-sampler', 'Party Sampler', 'Taste what is new in Sushi Go Party!', {
    roll: 'temaki', appetizers: ['tempura', 'tofu', 'dumpling'], specials: ['menu', 'wasabi'], dessert: 'green-tea-ice-cream',
  }),
  preset('master-menu', 'Master Menu', 'For seasoned Sushi Go! players who want to think!', {
    roll: 'temaki', appetizers: ['onigiri', 'tofu', 'sashimi'], specials: ['takeout-box', 'spoon'], dessert: 'fruit',
  }),
  preset('points-platter', 'Points Platter', 'Score big points!', {
    roll: 'uramaki', appetizers: ['onigiri', 'dumpling', 'edamame'], specials: ['tea', 'special-order'], dessert: 'green-tea-ice-cream',
  }),
  preset('cutthroat-combo', 'Cutthroat Combo', 'Interactive and in your face!', {
    roll: 'temaki', appetizers: ['eel', 'tofu', 'miso-soup'], specials: ['soy-sauce', 'spoon'], dessert: 'pudding',
  }),
  preset('big-banquet', 'Big Banquet', 'Works well with 6-8 players.', {
    roll: 'maki-roll', appetizers: ['tempura', 'dumpling', 'eel'], specials: ['chopsticks', 'spoon'], dessert: 'green-tea-ice-cream',
  }),
  preset('dinner-for-two', 'Dinner for Two', 'Works well with 2 players.', {
    roll: 'uramaki', appetizers: ['onigiri', 'tofu', 'miso-soup'], specials: ['special-order', 'menu'], dessert: 'fruit',
  }),
];

/** Valid for every player count 2-8. */
export const DEFAULT_MENU: Menu = structuredClone(PRESET_MENUS[0]!.menu);

/** Returns a human-readable problem with the menu for this table size, or null when playable. */
export function validateMenu(menu: Menu, playerCount: number): string | null {
  if (playerCount < 2 || playerCount > 8) return 'Sushi Go Party is played with 2 to 8 players.';
  const { roll, appetizers, specials, dessert } = menu;
  if (!isDishKey(roll) || DISHES[roll].category !== 'roll') return 'Pick exactly 1 type of rolls (maki roll, temaki or uramaki).';
  if (appetizers.length !== 3 || new Set(appetizers).size !== 3) return 'Pick exactly 3 different appetizers.';
  if (specials.length !== 2 || new Set(specials).size !== 2) return 'Pick exactly 2 different specials.';
  if (!isDishKey(dessert) || DISHES[dessert].category !== 'dessert') return 'Pick exactly 1 type of dessert.';
  if (!appetizers.every((k) => isDishKey(k) && DISHES[k].category === 'appetizer')) return 'Appetizer slots only accept appetizers.';
  if (!specials.every((k) => isDishKey(k) && DISHES[k].category === 'special')) return 'Special slots only accept specials.';
  for (const key of menuDishKeys(menu)) {
    const info = DISHES[key];
    if (playerCount < info.minPlayers || playerCount > info.maxPlayers) {
      return `${info.name} cannot be used in a ${playerCount} player game (${info.minPlayers}-${info.maxPlayers} players only).`;
    }
  }
  return null;
}

// --- Round setup tables ------------------------------------------------------------------------

/** Cards dealt to each player at the start of a round. */
export const handSizeFor = (playerCount: number): number => (playerCount <= 3 ? 10 : playerCount <= 5 ? 9 : playerCount <= 7 ? 8 : 7);

/** Dessert cards shuffled into the deck at the start of each round. */
export const dessertsForRound = (playerCount: number, round: number): number =>
  (playerCount >= 6 ? [7, 5, 3] : [5, 3, 2])[round - 1] ?? 0;

export const TOTAL_ROUNDS = 3;

/** Points for the first, second and third uramaki finisher of a round. */
export const URAMAKI_PLACES = [8, 5, 2] as const;
