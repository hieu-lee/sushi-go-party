import { DISHES, FRUIT_CARD_ICONS, FRUIT_TYPES, ONIGIRI_SHAPES, type DessertKey, type DishKey, type FruitType, type Menu } from './catalog';
import type { Card, PlayedCard, ScoreItem } from './types';

export interface ScoringPlayer {
  id: string;
  played: readonly PlayedCard[];
}

const live = (cards: readonly PlayedCard[]) => cards.filter((c) => !c.flipped);
const ofType = (cards: readonly PlayedCard[], type: DishKey) => live(cards).filter((c) => c.as.type === type);
const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** Players ranked by distinct positive totals, best first. Tied players share the place's full points. */
function rankPoints(totals: readonly { id: string; n: number }[], table: readonly number[]): Map<string, number> {
  const distinct = [...new Set(totals.map((t) => t.n).filter((n) => n > 0))].sort((a, b) => b - a);
  const result = new Map<string, number>();
  for (const { id, n } of totals) {
    const place = distinct.indexOf(n);
    if (place >= 0 && place < table.length) result.set(id, table[place]!);
  }
  return result;
}

const countSets = (n: number, size: number) => Math.floor(n / size);

const DUMPLING_POINTS = [0, 1, 3, 6, 10, 15] as const;
const ONIGIRI_POINTS = [0, 1, 4, 9, 16] as const;
const FRUIT_POINTS = [-2, 0, 1, 3, 6, 10] as const;

function onigiriPoints(cards: readonly PlayedCard[]): number {
  const shapeCounts = ONIGIRI_SHAPES.map((_, shape) => ofType(cards, 'onigiri').filter((c) => c.as.variant === shape).length);
  let points = 0;
  for (let layer = 1; layer <= Math.max(...shapeCounts); layer++) {
    points += ONIGIRI_POINTS[shapeCounts.filter((n) => n >= layer).length]!;
  }
  return points;
}

/** Largest group of equal color backgrounds among face-up cards. */
function biggestColorSet(cards: readonly PlayedCard[]): number {
  const groups = new Map<string, number>();
  for (const c of cards) {
    const group = c.flipped ? 'flipped' : DISHES[c.as.type].colorGroup;
    groups.set(group, (groups.get(group) ?? 0) + 1);
  }
  return Math.max(0, ...groups.values());
}

const distinctColors = (cards: readonly PlayedCard[]) => new Set(cards.map((c) => c.flipped ? 'flipped' : DISHES[c.as.type].colorGroup)).size;

/**
 * End-of-round scoring from the final play areas. Mid-round uramaki scoring is not included;
 * `uramakiPlacesClaimed` is how many of the 8/5/2 places were already taken that round.
 * Returns items per player, omitting dishes the player did not touch.
 */
export function scoreRound(players: readonly ScoringPlayer[], uramakiPlacesClaimed: number, roll: Menu['roll']): Map<string, ScoreItem[]> {
  const result = new Map<string, ScoreItem[]>(players.map((p) => [p.id, []]));
  const add = (id: string, dish: ScoreItem['dish'], label: string, points: number) => result.get(id)!.push({ dish, label, points });
  const count = (p: ScoringPlayer, type: DishKey) => ofType(p.played, type).length;
  const n = players.length;

  for (const p of players) {
    const nigiri = ofType(p.played, 'nigiri');
    if (nigiri.length > 0) {
      const tripled = nigiri.filter((c) => c.onWasabi !== undefined).length;
      add(p.id, 'nigiri', tripled > 0 ? `Nigiri x${nigiri.length} (${tripled} on wasabi)` : `Nigiri x${nigiri.length}`,
        sum(nigiri.map((c) => (c.as.variant ?? 0) * (c.onWasabi !== undefined ? 3 : 1))));
    }
  }

  const maki = rankPoints(players.map((p) => ({ id: p.id, n: sum(ofType(p.played, 'maki-roll').map((c) => c.as.variant ?? 0)) })), n >= 6 ? [6, 4, 2] : [6, 3]);
  for (const p of players) {
    if (maki.has(p.id)) add(p.id, 'maki-roll', 'Maki icons', maki.get(p.id)!);
  }

  const temaki = players.map((p) => ({ id: p.id, n: count(p, 'temaki') }));
  const most = Math.max(...temaki.map((t) => t.n));
  const fewest = Math.min(...temaki.map((t) => t.n));
  if (roll === 'temaki') {
    for (const t of temaki) {
      if (t.n === most) add(t.id, 'temaki', `Most temaki (${t.n})`, 4);
      if (t.n === fewest && n > 2) add(t.id, 'temaki', `Fewest temaki (${t.n})`, -4);
    }
  }

  const uramaki = players.map((p) => ({ id: p.id, n: sum(ofType(p.played, 'uramaki').map((c) => c.as.variant ?? 0)) }));
  const leader = Math.max(...uramaki.map((u) => u.n));
  const URAMAKI_PLACES = [8, 5, 2];
  if (leader > 0 && uramakiPlacesClaimed < URAMAKI_PLACES.length) {
    for (const u of uramaki) {
      if (u.n === leader) add(u.id, 'uramaki', `Most uramaki icons (${u.n})`, URAMAKI_PLACES[uramakiPlacesClaimed]!);
    }
  }

  for (const p of players) {
    const tempura = count(p, 'tempura');
    if (tempura > 0) add(p.id, 'tempura', `Tempura x${tempura}`, countSets(tempura, 2) * 5);
    const sashimi = count(p, 'sashimi');
    if (sashimi > 0) add(p.id, 'sashimi', `Sashimi x${sashimi}`, countSets(sashimi, 3) * 10);
    const dumplings = count(p, 'dumpling');
    if (dumplings > 0) add(p.id, 'dumpling', `Dumpling x${dumplings}`, DUMPLING_POINTS[Math.min(dumplings, 5)]!);
    const eel = count(p, 'eel');
    if (eel > 0) add(p.id, 'eel', `Eel x${eel}`, eel === 1 ? -3 : 7);
    const tofu = count(p, 'tofu');
    if (tofu > 0) add(p.id, 'tofu', `Tofu x${tofu}`, tofu === 1 ? 2 : tofu === 2 ? 6 : 0);
    if (count(p, 'onigiri') > 0) add(p.id, 'onigiri', `Onigiri x${count(p, 'onigiri')}`, onigiriPoints(p.played));
    const miso = count(p, 'miso-soup');
    if (miso > 0) add(p.id, 'miso-soup', `Miso soup x${miso}`, miso * 3);
  }

  const edamameHolders = players.filter((p) => count(p, 'edamame') > 0);
  for (const p of edamameHolders) {
    const opponents = edamameHolders.filter((o) => o.id !== p.id).length;
    add(p.id, 'edamame', `Edamame x${count(p, 'edamame')} (${opponents} opponents)`, count(p, 'edamame') * Math.min(4, opponents));
  }

  const mostColors = Math.max(...players.map((p) => distinctColors(p.played)));
  for (const p of players) {
    const soy = count(p, 'soy-sauce');
    if (soy > 0) add(p.id, 'soy-sauce', `Soy sauce x${soy} (${distinctColors(p.played)} colors)`, distinctColors(p.played) === mostColors ? soy * 4 : 0);
    const tea = count(p, 'tea');
    if (tea > 0) add(p.id, 'tea', `Tea x${tea} (biggest set ${biggestColorSet(p.played)})`, tea * biggestColorSet(p.played));
  }

  for (const p of players) {
    const flipped = p.played.filter((c) => c.flipped).length;
    if (flipped > 0) add(p.id, 'flipped', `Face-down cards x${flipped}`, flipped * 2);
  }

  return result;
}

/** Game-end scoring of the menu's dessert from each player's kept dessert cards (copied desserts included). */
export function scoreDesserts(players: readonly { id: string; desserts: readonly Card[] }[], dessert: DessertKey): Map<string, ScoreItem[]> {
  const result = new Map<string, ScoreItem[]>(players.map((p) => [p.id, []]));
  const add = (id: string, label: string, points: number) => result.get(id)!.push({ dish: dessert, label, points });
  const owned = (p: { desserts: readonly Card[] }) => p.desserts.filter((c) => c.type === dessert);

  if (dessert === 'pudding') {
    const totals = players.map((p) => ({ id: p.id, n: owned(p).length }));
    const most = Math.max(...totals.map((t) => t.n));
    const fewest = Math.min(...totals.map((t) => t.n));
    for (const t of totals) {
      if (t.n === most) add(t.id, `Most pudding (${t.n})`, 6);
      if (t.n === fewest && players.length > 2) add(t.id, `Fewest pudding (${t.n})`, -6);
    }
  } else if (dessert === 'green-tea-ice-cream') {
    for (const p of players) {
      const n = owned(p).length;
      if (n > 0) add(p.id, `Green tea ice cream x${n}`, countSets(n, 4) * 12);
    }
  } else {
    for (const p of players) {
      const icons = new Map<FruitType, number>(FRUIT_TYPES.map((t) => [t, 0]));
      for (const c of owned(p)) for (const fruit of FRUIT_CARD_ICONS[c.variant ?? 0]!) icons.set(fruit, icons.get(fruit)! + 1);
      for (const fruit of FRUIT_TYPES) {
        const n = icons.get(fruit)!;
        add(p.id, `${fruit} x${n}`, FRUIT_POINTS[Math.min(n, 5)]!);
      }
    }
  }
  return result;
}
